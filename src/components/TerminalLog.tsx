import React, { useEffect, useRef, useState } from "react";
import { Terminal, Copy, Check } from "lucide-react";

export interface LogEntry {
  id: string;
  timestamp: string;
  type: "info" | "command" | "ai_thought" | "error" | "success";
  message: string;
}

interface TerminalLogProps {
  logs: LogEntry[];
}

export const TerminalLog: React.FC<TerminalLogProps> = ({ logs }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  const getColor = (type: LogEntry["type"]) => {
    switch (type) {
      case "command": return "text-blue-400";
      case "ai_thought": return "text-purple-400";
      case "error": return "text-red-400";
      case "success": return "text-green-400";
      default: return "text-gray-300";
    }
  };

  const handleCopy = () => {
    const text = logs.map((l) => `[${l.timestamp}] ${l.message}`).join("\n");
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col h-full bg-gray-950 rounded-lg border border-gray-800 overflow-hidden font-mono text-sm">
      <div className="flex items-center justify-between px-4 py-2 bg-gray-900 border-b border-gray-800 text-gray-400">
        <div className="flex items-center gap-2">
          <Terminal size={16} />
          <span>Agent Terminal</span>
        </div>
        <button
          onClick={handleCopy}
          className="p-1 hover:bg-gray-800 rounded transition-colors text-gray-400 hover:text-white flex items-center gap-1.5 text-xs"
          title="Copy logs"
        >
          {copied ? <Check size={14} className="text-green-400" /> : <Copy size={14} />}
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <div ref={scrollRef} className="flex-1 p-4 overflow-y-auto space-y-2">
        {logs.length === 0 ? (
          <div className="text-gray-600 italic">No logs yet. Enter a goal to start.</div>
        ) : (
          logs.map((log) => (
            <div key={log.id} className="flex gap-3">
              <span className="text-gray-600 shrink-0">[{log.timestamp}]</span>
              <span className={getColor(log.type)}>{log.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};