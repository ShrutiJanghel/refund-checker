import { TextInput } from "@inkjs/ui";
import { Box, Text, useApp, useInput } from "ink";
import React, { useCallback, useRef, useState } from "react";
import {
  GEMINI_MODEL,
  GEMINI_TEMPERATURE,
  chatTurn,
  mergeFacts,
  type ChatTurn,
} from "./gemini.js";
import { refundEvents } from "./events.js";
import { buildFollowUp, describeMemory, emptyMemory, mergeMemory } from "./memory.js";
import { friendlyApiError } from "./retry.js";
import {
  describeDraft,
  evaluateRefund,
  missingFields,
  validateRequest,
  type RefundDraft,
  type RefundRequest,
  type RefundResult,
} from "./sop.js";

interface Message {
  id: number;
  kind: "info" | "user" | "assistant" | "error" | "decision";
  text: string;
  result?: RefundResult;
}

const CONFIRM = /^(yes|y|confirm|ok|okay|proceed)$/i;
const CANCEL = /^(no|n|cancel|wrong|change|redo)$/i;
const QUIT = /^(quit|exit|q)$/i;
const RETRY = /^(retry|again)$/i;

function MessageLine({ message }: { message: Message }): React.ReactElement {
  if (message.kind === "decision" && message.result) {
    const { decision, reason, paybackMethod } = message.result;
    const color = decision === "APPROVE" ? "green" : decision === "REJECT" ? "red" : "yellow";
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} marginBottom={1}>
        <Text bold color={color}>
          DECISION: {decision}
        </Text>
        <Text>{reason}</Text>
        <Text dimColor>Pay back via: {paybackMethod}</Text>
      </Box>
    );
  }

  const style = {
    info: { label: "bot", color: "cyan" },
    user: { label: "you", color: "white" },
    assistant: { label: "bot", color: "yellow" },
    error: { label: "err", color: "red" },
    decision: { label: "bot", color: "green" },
  }[message.kind] as { label: string; color: "cyan" | "white" | "yellow" | "red" | "green" };

  return (
    <Box marginBottom={1}>
      <Text bold color={style.color}>
        {style.label}:
      </Text>
      <Text>{" " + message.text}</Text>
    </Box>
  );
}

export default function App(): React.ReactElement {
  const { exit } = useApp();
  const idRef = useRef(0);
  const lastPromptRef = useRef<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: idRef.current++,
      kind: "info",
      text: "Hi! Describe a refund request in plain English. I will remember what you tell me, ask only for what is missing, then apply the cafe SOP exactly.",
    },
  ]);
  const [draft, setDraft] = useState<RefundDraft>({});
  const [memory, setMemory] = useState(emptyMemory);
  const [pending, setPending] = useState<RefundRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryInfo, setRetryInfo] = useState<{ attempt: number; total: number } | null>(null);
  const [inputKey, setInputKey] = useState(0);

  useInput((input, key) => {
    if (key.ctrl && input === "c") exit();
  });

  const push = useCallback((kind: Message["kind"], text: string, result?: RefundResult) => {
    setMessages((previous) => [...previous, { id: idRef.current++, kind, text, result }]);
    const role =
      kind === "error" ? "error" : kind === "decision" ? "decision" : kind === "user" ? "user" : "assistant";
    refundEvents.publish({ type: "message", role, text });
    if (result) {
      refundEvents.publish({
        type: "decision",
        decision: result.decision,
        reason: result.reason,
        paybackMethod: result.paybackMethod,
      });
    }
  }, []);

  const runTurn = useCallback(
    async (text: string, isRetry: boolean) => {
      if (!isRetry) {
        push("user", text);
        lastPromptRef.current = text;
      }
      setBusy(true);
      refundEvents.publish({ type: "status", phase: "thinking" });
      const wasPending = pending;

      try {
        if (!isRetry && wasPending && CONFIRM.test(text)) {
          const result = evaluateRefund(wasPending);
          push("decision", result.decision, result);
          setPending(null);
          setDraft({});
          refundEvents.publish({ type: "facts", draft: {} });
          return;
        }
        if (!isRetry && wasPending && CANCEL.test(text)) {
          setPending(null);
          setDraft({});
          refundEvents.publish({ type: "facts", draft: {} });
          push("assistant", "Okay, let's start over. Please describe the refund request again.");
          return;
        }

        const history: ChatTurn[] = messages
          .filter((message) => message.kind === "user" || message.kind === "assistant")
          .map((message) => ({
            role: message.kind === "user" ? "user" : "assistant",
            text: message.text,
          }));

        const response = await chatTurn({
          history,
          latest: text,
          knownFacts: draft,
          knownMemory: memory,
          missing: missingFields(draft),
          onRetry: (attempt, total) => {
            setRetryInfo({ attempt, total });
            refundEvents.publish({ type: "status", phase: "retrying", attempt, total });
          },
        });
        setRetryInfo(null);
        const updatedMemory = mergeMemory(memory, response.memory);
        setMemory(updatedMemory);
        refundEvents.publish({ type: "memory", memory: updatedMemory });

        if (response.intent === "answer") {
          // Questions are answered from memory; nothing collected is changed.
          push("assistant", response.answer || "I don't have that yet.");
          return;
        }

        const next = mergeFacts(draft, response.facts);
        setDraft(next);
        refundEvents.publish({ type: "facts", draft: next });
        if (wasPending) setPending(null);

        const missing = missingFields(next);
        if (missing.length > 0) {
          const followUp = buildFollowUp(missing, response.reply);
          if (followUp) push("assistant", followUp);
          return;
        }

        const request = validateRequest(next);
        setPending(request);
        push("assistant", `I have all five facts: ${describeDraft(next)}. Type 'confirm' to apply the SOP, or 'no' to start over.`);
      } catch (error) {
        // Keep messages, facts, memory and any pending request intact.
        setRetryInfo(null);
        push("error", friendlyApiError(error));
      } finally {
        setBusy(false);
        refundEvents.publish({ type: "status", phase: "idle" });
      }
    },
    [draft, exit, memory, messages, pending, push],
  );

  const handleSubmit = useCallback(
    (value: string) => {
      const text = value.trim();
      if (!text || busy) return;
      setInputKey((key) => key + 1);

      if (QUIT.test(text)) {
        exit();
        return;
      }
      if (RETRY.test(text)) {
        const last = lastPromptRef.current;
        if (!last) {
          push("assistant", "Nothing to retry yet - tell me about a refund request first.");
          return;
        }
        void runTurn(last, true);
        return;
      }
      void runTurn(text, false);
    },
    [busy, exit, push, runTurn],
  );

  return (
    <Box flexDirection="column" paddingX={1} paddingY={1}>
      <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1} marginBottom={1}>
        <Text bold color="cyan">
          Chai Corner Cafe - Refund Assistant
        </Text>
        <Text dimColor>SOP: 7 days | bill shown | unopened | INR 500 manager limit</Text>
        <Text dimColor>
          Gemini: {GEMINI_MODEL} (temperature {GEMINI_TEMPERATURE}) | Ctrl+C or 'quit' to exit
        </Text>
      </Box>

      <Box flexDirection="column" marginBottom={1}>
        {messages.slice(-14).map((message) => (
          <MessageLine key={message.id} message={message} />
        ))}
      </Box>

      <Box flexDirection="column">
        <Text dimColor>Known: {describeMemory(memory)}</Text>
        <Text dimColor>Collected: {describeDraft(draft)}</Text>
        {busy ? (
          <Text color="yellow">
            {retryInfo
              ? `Gemini is busy, retrying (${retryInfo.attempt}/${retryInfo.total})...`
              : "Gemini is reading..."}
          </Text>
        ) : (
          <Box>
            <Text bold color="green">
              {pending ? "confirm> " : "you> "}
            </Text>
            <TextInput
              key={inputKey}
              isDisabled={busy}
              placeholder={
                pending
                  ? "confirm or no"
                  : "e.g. a chai latte bought yesterday, bill shown, sealed, 750 upi"
              }
              onSubmit={handleSubmit}
            />
          </Box>
        )}
        <Text dimColor>
          {pending
            ? "Type 'confirm' for the SOP decision, 'no' to start over, or ask a question."
            : "Ask a question, type 'retry' after an error, or 'quit' to exit. Decisions are computed locally."}
        </Text>
      </Box>
    </Box>
  );
}
