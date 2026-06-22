import React, { useMemo } from "react";
import { Code2, Target } from "lucide-react";
import { parseXmlNodes } from "@/lib/adb";

interface XmlViewerProps {
  xmlData: string;
  onTapNode: (x: number, y: number, name: string) => void;
}

export const XmlViewer: React.FC<XmlViewerProps> = ({ xmlData, onTapNode }) => {
  const nodes = useMemo(() => parseXmlNodes(xmlData), [xmlData]);

  return (
    <div className="flex flex-col h-full bg-gray-950 rounded-lg border border-gray-800 overflow-hidden text-sm">
      <div className="flex items-center gap-2 px-4 py-2 bg-gray-900 border-b border-gray-800 text-gray-400 font-mono">
        <Code2 size={16} />
        <span>Interactive UI Tree (Click to Tap)</span>
      </div>
      <div className="flex-1 p-4 overflow-y-auto space-y-1">
        {!xmlData ? (
          <div className="text-gray-500 font-mono text-xs">Waiting for UI Automator Dump...</div>
        ) : nodes.length === 0 ? (
          <div className="text-gray-500 font-mono text-xs">No interactable nodes found.</div>
        ) : (
          nodes.map((node, i) => (
            <div key={i} className="flex items-center justify-between group p-2 hover:bg-gray-800 rounded border border-transparent hover:border-gray-700 transition-colors">
              <div className="flex flex-col overflow-hidden whitespace-nowrap mr-2">
                <span className="text-blue-400 font-mono text-xs truncate">
                  {node.className.split('.').pop()}
                </span>
                {(node.text || node.contentDesc) && (
                  <span className="text-green-400 text-xs truncate">
                    "{node.text || node.contentDesc}"
                  </span>
                )}
              </div>
              <button
                onClick={() => onTapNode(node.bounds.centerX, node.bounds.centerY, node.text || node.contentDesc || node.className)}
                className="p-1.5 opacity-0 group-hover:opacity-100 text-gray-400 hover:text-white hover:bg-blue-600 rounded transition-all shrink-0"
                title={`Tap at ${node.bounds.centerX}, ${node.bounds.centerY}`}
              >
                <Target size={14} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};