import React, { useState, useEffect, useRef } from "react";
import { Code2, Link2, Activity, MonitorPlay, Bot, Key, Square, Settings2, Save, Play, List, FileVideo, RefreshCw, Trash2, PlayCircle, Eye, EyeOff, Folder } from "lucide-react";
import { TerminalLog, LogEntry } from "@/components/TerminalLog";
import { XmlViewer } from "@/components/XmlViewer";
import { adbExecute, adbDumpXml, adbTap, startScrcpy, parseXmlNodes } from "@/lib/adb";

interface SequenceStep {
  action: "tap" | "type" | "back";
  x?: number;
  y?: number;
  text?: string;
  reason?: string;
  nodeInfo?: {
    class?: string;
    text?: string;
    desc?: string;
    resourceId?: string;
  };
}

interface SavedSequence {
  name: string;
  data: SequenceStep[];
}

interface BatchItem {
  filename: string;
  localVideoPath: string;
  title: string;
}

interface BatchFolder {
  id: string;
  items: BatchItem[];
}

export default function Index() {
  const [isRunning, setIsRunning] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [xmlData, setXmlData] = useState("");
  const [connected, setConnected] = useState(false);
  const [showXmlViewer, setShowXmlViewer] = useState(true);
  
  const [useAI, setUseAI] = useState(true);
  const [showVisionLog, setShowVisionLog] = useState(false);
  const showVisionLogRef = useRef(false);
  const [apiKey, setApiKey] = useState(localStorage.getItem("anthropic_key") || "");
  const [goal, setGoal] = useState("Open TikTok, tap the plus/upload button, select the target video, wait for processing, type the caption, and post the video.");
  const abortRef = useRef<boolean>(false);

  const [currentSequence, setCurrentSequence] = useState<SequenceStep[]>([]);
  const [sequenceName, setSequenceName] = useState("");
  const [availableSequences, setAvailableSequences] = useState<SavedSequence[]>([]);
  const [selectedSequenceName, setSelectedSequenceName] = useState<string>("");

  const [batches, setBatches] = useState<BatchFolder[]>([]);
  const [isPushingMedia, setIsPushingMedia] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<BatchItem[]>([]);
  const [pushedVideoCount, setPushedVideoCount] = useState(0);

  // Ref so startBatchAutomation inside useEffect can always see latest batches
  const batchesRef = useRef<BatchFolder[]>([]);
  const connectedRef = useRef(false);

  const handleApiKeyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setApiKey(e.target.value);
    localStorage.setItem("anthropic_key", e.target.value);
  };

  const handleVisionToggle = (e: React.ChangeEvent<HTMLInputElement>) => {
    setShowVisionLog(e.target.checked);
    showVisionLogRef.current = e.target.checked;
  };

  const loadSequences = async () => {
    try {
      const res = await fetch('/api/sequences');
      if (res.ok) {
        const data = await res.json();
        setAvailableSequences(data.sequences);
        if (data.sequences.length > 0 && !selectedSequenceName) {
          setSelectedSequenceName(data.sequences[0].name);
        }
      }
    } catch (e) {
      console.error("Failed to load sequences", e);
    }
  };

  const fetchPushedVideoCount = async () => {
    try {
      const res = await fetch('/api/pushed-videos');
      if (res.ok) {
        const data = await res.json();
        setPushedVideoCount((data.filenames || []).length);
      }
    } catch (e) {
      console.error("Failed to fetch pushed video history", e);
    }
  };

  const scanBatches = async (): Promise<BatchFolder[]> => {
    addLog("info", "Scanning local output directory for batches...");
    try {
      await fetchPushedVideoCount();
      const res = await fetch('/api/scan-batches');
      const data = await res.json();
      if (data.error) {
        addLog("error", `Scan Error: ${data.error}`);
        return [];
      } else {
        const found: BatchFolder[] = data.batches;
        setBatches(found);
        batchesRef.current = found;
        const totalVideos = found.reduce((acc, b) => acc + b.items.length, 0);
        addLog("success", `Found ${found.length} batch folder(s) with ${totalVideos} unposted video(s).`);
        return found;
      }
    } catch (e: any) {
      addLog("error", `Failed to scan batches: ${e.message}`);
      return [];
    }
  };

  const resetAllHistory = async () => {
    try {
      await Promise.all([
        fetch('/api/pushed-batches', { method: 'DELETE' }),
        fetch('/api/pushed-videos', { method: 'DELETE' }),
      ]);
      setPushedVideoCount(0);
      addLog("info", "Both batch and video history files cleared.");
      scanBatches();
    } catch (e: any) {
      addLog("error", `Failed to reset history: ${e.message}`);
    }
  };

  const recordVideoPosted = async (filename: string) => {
    try {
      await fetch('/api/pushed-videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename }),
      });
      setPushedVideoCount(prev => prev + 1);
    } catch (e) {
      console.error("Failed to record video as posted", e);
    }
  };

  const startBatchAutomation = async (batch: BatchFolder) => {
    if (!connectedRef.current) { addLog("error", "Cannot automate. Connect a device first."); return; }
    if (useAI && !apiKey) { addLog("error", "Please provide an Anthropic API Key to use the AI Agent."); return; }

    setIsPushingMedia(true);
    abortRef.current = false;
    setUploadQueue(batch.items);
    addLog("info", `🚀 Starting Full Automation for Batch: ${batch.id} (${batch.items.length} videos)`);
    let allSuccess = true;

    for (let i = 0; i < batch.items.length; i++) {
      if (abortRef.current) { addLog("error", "Batch automation aborted by user."); allSuccess = false; break; }

      const item = batch.items[i];
      addLog("info", `=== AUTOMATING VIDEO ${i+1}/${batch.items.length}: ${item.filename} ===`);

      try {
        addLog("command", `$ adb push "${item.filename}"`);
        const pushRes = await fetch('/api/push-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ localVideoPath: item.localVideoPath, filename: item.filename })
        });
        if (!pushRes.ok) throw new Error("Push request failed");
        addLog("success", `Video pushed to device successfully.`);
      } catch (e: any) {
        addLog("error", `Failed to push ${item.filename}. Aborting batch.`);
        allSuccess = false;
        break;
      }

      await new Promise(r => setTimeout(r, 4000));
      const agentSuccess = await runAgent(item);

      try {
        addLog("command", `$ adb shell rm "${item.filename}"`);
        await fetch('/api/delete-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: item.filename })
        });
        addLog("success", `Cleaned up ${item.filename} from device.`);
      } catch (e) {
        addLog("error", `Failed to delete ${item.filename} from device. Continuing anyway...`);
      }

      setUploadQueue(prev => prev.filter(q => q.filename !== item.filename));

      if (!agentSuccess) {
        addLog("error", `Agent failed to post ${item.filename}. Stopping the entire batch automation.`);
        allSuccess = false;
        break;
      }

      await recordVideoPosted(item.filename);
      addLog("success", `📝 Recorded "${item.filename}" in video history.`);

      if (i < batch.items.length - 1 && !abortRef.current) {
        try {
          addLog("info", "Applying TikTok cache reset between videos...");
          addLog("command", "$ adb shell am force-stop com.zhiliaoapp.musically");
          await adbExecute("am force-stop com.zhiliaoapp.musically");
          addLog("command", "$ adb shell pm clear com.android.providers.media");
          await adbExecute("pm clear com.android.providers.media");
          addLog("success", "TikTok force-stopped and OS media cache cleared.");
          await new Promise(r => setTimeout(r, 4000));
        } catch (err: any) {
          addLog("error", `Cache reset failed: ${err.message}. Continuing...`);
        }
      }
    }

    if (allSuccess) {
      addLog("success", `🎉 Batch ${batch.id} fully completed!`);
      await fetch('/api/pushed-batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: batch.id })
      });
    }

    await scanBatches();

    setIsPushingMedia(false);
    setUploadQueue([]);
  };

  const saveSequence = async () => {
    if (!sequenceName.trim()) { addLog("error", "Please enter a name for your sequence."); return; }
    try {
      const res = await fetch('/api/sequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: sequenceName, sequence: currentSequence })
      });
      if (res.ok) {
        const data = await res.json();
        addLog("success", `Saved sequence locally to saved_sequences/${data.name}.json`);
        setSequenceName("");
        await loadSequences();
      } else {
        throw new Error("Server rejected save");
      }
    } catch (e: any) {
      addLog("error", `Failed to save sequence: ${e.message}`);
    }
  };

  const addLog = (type: LogEntry["type"], message: string) => {
    setLogs((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).substring(7),
        timestamp: new Date().toLocaleTimeString(),
        type,
        message,
      },
    ]);
  };

  const testConnection = async (): Promise<boolean> => {
    try {
      await adbExecute("echo 'ADB connection active'");
      setConnected(true);
      connectedRef.current = true;
      addLog("success", "Connected to local ADB device successfully.");
      return true;
    } catch (e) {
      setConnected(false);
      connectedRef.current = false;
      addLog("error", "ADB not found. Check if you are running locally and USB debugging is enabled.");
      return false;
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    const init = async () => {
      const isConnected = await testConnection();
      await loadSequences();
      const foundBatches = await scanBatches();

      if (autostart) {
        if (!isConnected) {
          addLog("error", "⚡ Autostart: Device not connected. Cannot start automation.");
          return;
        }
        if (foundBatches.length === 0) {
          addLog("info", "⚡ Autostart: No unposted batches found. Nothing to do.");
          return;
        }
        addLog("success", `⚡ Autostart triggered! Starting automation for first batch: ${foundBatches[0].id}`);
        // Small delay so logs are visible before automation kicks off
        await new Promise(r => setTimeout(r, 1000));
        await startBatchAutomation(foundBatches[0]);
      }
    };

    init();
  }, []);

  const dumpUI = async () => {
    if (!connectedRef.current) return null;
    try {
      const xml = await adbDumpXml();
      setXmlData(xml);
      return xml;
    } catch (err: any) {
      return null;
    }
  };

  const handleLaunchScrcpy = async () => {
    if (!connected) return;
    addLog("command", "$ scrcpy --window-title 'Dyad Agent - Live View'");
    try {
      await startScrcpy();
      addLog("success", "Scrcpy native window launched.");
    } catch (err: any) {
      addLog("error", `Failed to launch Scrcpy: Make sure it's installed on your computer.`);
    }
  };

  const handleInteractiveTap = async (x: number, y: number, name: string) => {
    addLog("command", `$ adb shell input tap ${x} ${y}`);
    try {
      await adbTap(x, y);
      addLog("success", `Tapped element at coordinates ${x}, ${y}`);
      setTimeout(dumpUI, 800);
    } catch (err: any) {
      addLog("error", `Tap failed: ${err.message}`);
    }
  };

  const stopAgent = () => {
    abortRef.current = true;
    addLog("info", "Sending stop signal to agent...");
  };

  const escapeForAdb = (line: string): string => {
    return line
      .replace(/\\/g, '\\\\')
      .replace(/ /g, '%s')
      .replace(/"/g, '\\"')
      .replace(/#/g, '\\#')
      .replace(/&/g, '\\&')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
      .replace(/;/g, '\\;')
      .replace(/`/g, '\\`')
      .replace(/'/g, "\\'");
  };

  const typeMultilineText = async (text: string) => {
    const lines = text.split('\n').filter(l => l.trim() !== '');
    for (let i = 0; i < lines.length; i++) {
      const escaped = escapeForAdb(lines[i]);
      addLog("command", `$ adb shell input text "${lines[i]}"`);
      await adbExecute(`input text ${escaped}`);
      await new Promise(r => setTimeout(r, 500));
      if (i < lines.length - 1) {
        await adbExecute('input keyevent 66');
        await new Promise(r => setTimeout(r, 300));
      }
    }
  };

  const runAgent = async (overrideItem?: BatchItem): Promise<boolean> => {
    if (!connectedRef.current) { addLog("error", "Please connect a device first."); return false; }
    
    setIsRunning(true);
    abortRef.current = false;

    addLog("info", "Auto-opening TikTok...");
    addLog("command", "$ adb shell monkey -p com.zhiliaoapp.musically -c android.intent.category.LAUNCHER 1");
    try {
      await adbExecute("monkey -p com.zhiliaoapp.musically -c android.intent.category.LAUNCHER 1");
      addLog("info", "Waiting for TikTok to load (4s)...");
      for(let i=0; i<4; i++) {
        if (abortRef.current) break;
        await new Promise(r => setTimeout(r, 1000));
      }
    } catch (e) {
      addLog("error", "Failed to launch TikTok.");
      setIsRunning(false);
      return false;
    }

    if (overrideItem) {
      addLog("info", `🚀 Starting Deterministic Hardcoded Flow for: ${overrideItem.filename}`);
      
      const waitForElement = async (resourceId: string | string[], textSub?: string, maxAttempts = 20) => {
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (abortRef.current) return null;
          const xml = await dumpUI(); 
          if (xml) {
            const allNodes = parseXmlNodes(xml);
            if (showVisionLogRef.current) {
              const formattedVision = allNodes
                .filter(n => n.resourceId || n.text || n.contentDesc)
                .map(n => `[${n.className.split('.').pop()}] ${n.resourceId ? `id:"${n.resourceId.split('/').pop()}" ` : ''}${n.text ? `text:"${n.text}" ` : ''}${n.contentDesc ? `desc:"${n.contentDesc}" ` : ''}at (${n.bounds.centerX}, ${n.bounds.centerY})`)
                .join(" | ");
              addLog("info", `Vision Data:\n  ${formattedVision}`);
            }
            const found = allNodes.find(n => {
              const hasIdFilter = Array.isArray(resourceId) ? resourceId.length > 0 && resourceId.some(id => id !== '') : resourceId !== '';
              const matchId = hasIdFilter
                ? (Array.isArray(resourceId) ? resourceId.some(id => n.resourceId === id) : n.resourceId === resourceId)
                : true;
              const matchText = textSub ? (n.text?.toLowerCase().includes(textSub.toLowerCase()) || n.contentDesc?.toLowerCase().includes(textSub.toLowerCase())) : true;
              return matchId && matchText;
            });
            if (found) {
              addLog("ai_thought", `✅ Found target: ${textSub ? `text:"${textSub}"` : ''} ${resourceId ? `id:${Array.isArray(resourceId) ? resourceId.join(' OR ') : resourceId}` : ''} at (${found.bounds.centerX}, ${found.bounds.centerY})`);
              return found;
            }
          }
          addLog("info", `Polling for ${textSub ? `text:"${textSub}"` : ''} ${resourceId ? `id:${Array.isArray(resourceId) ? resourceId.join(' OR ') : resourceId}` : ''}... (${attempt + 1}/${maxAttempts})`);
          await new Promise(r => setTimeout(r, 1500));
        }
        return null;
      };

      try {
        const createBtn = await waitForElement("com.zhiliaoapp.musically:id/neq");
        if (!createBtn) throw new Error("Timeout waiting for Create (+) button");
        
        let transitioned = false;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (abortRef.current) break;
          addLog("command", `$ adb shell input tap ${createBtn.bounds.centerX} ${createBtn.bounds.centerY}`);
          await adbTap(createBtn.bounds.centerX, createBtn.bounds.centerY);
          for (let wait = 0; wait < 5; wait++) {
            if (abortRef.current) break;
            await new Promise(r => setTimeout(r, 1000));
            const xml = await dumpUI();
            if (xml && (xml.includes('upload_hot_area') || xml.includes(':id/pps'))) {
              transitioned = true;
              break;
            }
          }
          if (transitioned) break;
          addLog("info", "Create screen hasn't opened yet. Retrying tap on Create button...");
        }

        const uploadHotAreaId = "com.zhiliaoapp.musically:id/upload_hot_area";
        const ppsId = "com.zhiliaoapp.musically:id/pps";
        let uploadBtn = await waitForElement([uploadHotAreaId, ppsId]);
        
        if (uploadBtn && uploadBtn.resourceId === ppsId) {
          addLog("info", "Permissions dialog detected (pps), tapping to close...");
          addLog("command", `$ adb shell input tap ${uploadBtn.bounds.centerX} ${uploadBtn.bounds.centerY}`);
          await adbTap(uploadBtn.bounds.centerX, uploadBtn.bounds.centerY);
          await new Promise(r => setTimeout(r, 1500));
          uploadBtn = await waitForElement(uploadHotAreaId);
        }

        if (!uploadBtn) throw new Error("Timeout waiting for Gallery/Upload area");
        addLog("command", `$ adb shell input tap ${uploadBtn.bounds.centerX} ${uploadBtn.bounds.centerY}`);
        await adbTap(uploadBtn.bounds.centerX, uploadBtn.bounds.centerY);
        await new Promise(r => setTimeout(r, 2000));

        const galleryNext = await waitForElement("com.zhiliaoapp.musically:id/w1e", "next");
        if (!galleryNext) throw new Error("Timeout waiting for Gallery grid to load");

        const folderDropdown = await waitForElement("com.zhiliaoapp.musically:id/lgm");
        if (!folderDropdown) throw new Error("Timeout waiting for folder dropdown");
        addLog("command", `$ adb shell input tap ${folderDropdown.bounds.centerX} ${folderDropdown.bounds.centerY}  (folder dropdown)`);
        await adbTap(folderDropdown.bounds.centerX, folderDropdown.bounds.centerY);
        await new Promise(r => setTimeout(r, 1500));

        addLog("info", "Waiting for Movies folder in dropdown...");
        const moviesFolder = await waitForElement("", "Movies", 10);
        if (!moviesFolder) throw new Error("Timeout waiting for Movies folder in dropdown");
        addLog("command", `$ adb shell input tap ${moviesFolder.bounds.centerX} ${moviesFolder.bounds.centerY}  (Movies folder)`);
        await adbTap(moviesFolder.bounds.centerX, moviesFolder.bounds.centerY);
        await new Promise(r => setTimeout(r, 2000));

        addLog("command", "$ adb shell input tap 182 517  (first video)");
        await adbTap(182, 517);
        await new Promise(r => setTimeout(r, 2000));

        const firstNext = await waitForElement("com.zhiliaoapp.musically:id/w1e", "next");
        if (!firstNext) throw new Error("Timeout waiting for Gallery Next button");
        addLog("command", `$ adb shell input tap ${firstNext.bounds.centerX} ${firstNext.bounds.centerY}`);
        await adbTap(firstNext.bounds.centerX, firstNext.bounds.centerY);
        await new Promise(r => setTimeout(r, 2000));

        const thirdNext = await waitForElement("com.zhiliaoapp.musically:id/oqa", "next");
        if (!thirdNext) throw new Error("Timeout waiting for Editor tools Next button");
        addLog("command", `$ adb shell input tap ${thirdNext.bounds.centerX} ${thirdNext.bounds.centerY}`);
        await adbTap(thirdNext.bounds.centerX, thirdNext.bounds.centerY);
        await new Promise(r => setTimeout(r, 2000));

        const captionField = await waitForElement("com.zhiliaoapp.musically:id/gjp");
        if (!captionField) throw new Error("Timeout waiting for Caption input field");
        addLog("command", `$ adb shell input tap ${captionField.bounds.centerX} ${captionField.bounds.centerY}`);
        await adbTap(captionField.bounds.centerX, captionField.bounds.centerY);
        await new Promise(r => setTimeout(r, 1000));

        addLog("command", "Clearing caption field...");
        await adbExecute("input keyevent KEYCODE_CTRL_A");
        await new Promise(r => setTimeout(r, 300));
        await adbExecute("input keyevent KEYCODE_DEL");
        await new Promise(r => setTimeout(r, 500));

        addLog("command", `Typing caption (${overrideItem.title.split('\n').filter(l => l.trim()).length} lines)...`);
        await typeMultilineText(overrideItem.title);
        await new Promise(r => setTimeout(r, 1000));

        addLog("command", "Pressing space after caption...");
        await adbExecute("input keyevent 62");
        await new Promise(r => setTimeout(r, 300));

        addLog("command", "$ adb shell input keyevent 4 (back to close keyboard)");
        await adbExecute("input keyevent 4");
        await new Promise(r => setTimeout(r, 1500));

        const postBtn = await waitForElement("com.zhiliaoapp.musically:id/rtq", "post");
        if (!postBtn) throw new Error("Timeout waiting for Post button");
        addLog("command", `$ adb shell input tap ${postBtn.bounds.centerX} ${postBtn.bounds.centerY}`);
        await adbTap(postBtn.bounds.centerX, postBtn.bounds.centerY);
        await new Promise(r => setTimeout(r, 2000));

        addLog("info", "Polling for upload completion...");
        let uploadComplete = false;
        for (let attempt = 0; attempt < 20; attempt++) {
          if (abortRef.current) break;
          const xml = await dumpUI();
          if (xml) {
            if (showVisionLogRef.current) {
              const allNodes = parseXmlNodes(xml);
              const formattedVision = allNodes
                .filter(n => n.resourceId || n.text || n.contentDesc)
                .map(n => `[${n.className.split('.').pop()}] ${n.resourceId ? `id:"${n.resourceId.split('/').pop()}" ` : ''}${n.text ? `text:"${n.text}" ` : ''}${n.contentDesc ? `desc:"${n.contentDesc}" ` : ''}at (${n.bounds.centerX}, ${n.bounds.centerY})`)
                .join(" | ");
              addLog("info", `Vision Data:\n  ${formattedVision}`);
            }
            if (
              xml.includes('text="For You"') || 
              xml.includes('text="Following"') || 
              xml.includes('text="For you"') ||
              xml.includes('2s ago') ||
              xml.includes('Just now') ||
              xml.includes('Add 1st comments') ||
              xml.includes('0 likes')
            ) {
              uploadComplete = true;
              break;
            }
          }
          addLog("info", `Waiting for upload to finish... (${attempt + 1}/20)`);
          await new Promise(r => setTimeout(r, 3000));
        }

        if (uploadComplete) {
          addLog("success", "Upload verified! Deterministic flow completed successfully.");
          setIsRunning(false);
          return true;
        } else {
          throw new Error("Upload verification timed out.");
        }

      } catch (err: any) {
        addLog("error", `Deterministic Flow failed: ${err.message}`);
        setIsRunning(false);
        return false;
      } finally {
        setIsRunning(false);
        abortRef.current = false;
      }
    }

    let activeSequenceToReplay: SequenceStep[] = [];

    if (useAI) {
      if (!apiKey) { addLog("error", "Please provide an Anthropic API Key to use the AI Agent."); setIsRunning(false); return false; }
      setCurrentSequence([]);
      addLog("info", `Starting Generic AI Session. Goal: "${goal}"`);
    } else {
      const selected = availableSequences.find(s => s.name === selectedSequenceName);
      if (!selected || selected.data.length === 0) { addLog("error", "No valid saved sequence selected."); setIsRunning(false); return false; }
      activeSequenceToReplay = selected.data;
      addLog("info", `Starting Smart Replay of "${selected.name}.json" (${activeSequenceToReplay.length} steps)...`);
    }

    if (!useAI) {
      try {
        for (let i = 0; i < activeSequenceToReplay.length; i++) {
          if (abortRef.current) break;
          const step = activeSequenceToReplay[i];
          
          if (step.action === 'tap' && step.x && step.y) {
            const searchName = step.nodeInfo?.text || step.nodeInfo?.desc || step.nodeInfo?.resourceId;
            addLog("info", `Replay Step ${i + 1}/${activeSequenceToReplay.length}: Look for ${searchName ? `"${searchName}"` : `coordinates (${step.x}, ${step.y})`}`);
            let targetX = step.x;
            let targetY = step.y;

            if (searchName) {
              for (let attempt = 0; attempt < 12; attempt++) {
                if (abortRef.current) break;
                const xml = await dumpUI();
                if (xml) {
                  const allNodes = parseXmlNodes(xml);
                  if (showVisionLogRef.current) {
                    const formattedVision = allNodes
                      .filter(n => n.resourceId || n.text || n.contentDesc)
                      .map(n => `[${n.className.split('.').pop()}] ${n.resourceId ? `id:"${n.resourceId.split('/').pop()}" ` : ''}${n.text ? `text:"${n.text}" ` : ''}${n.contentDesc ? `desc:"${n.contentDesc}" ` : ''}at (${n.bounds.centerX}, ${n.bounds.centerY})`)
                      .join(" | ");
                    addLog("info", `Vision Data:\n  ${formattedVision}`);
                  }
                  const matchedNode = allNodes.find(n => 
                    (step.nodeInfo?.text && n.text === step.nodeInfo.text) ||
                    (step.nodeInfo?.desc && n.contentDesc === step.nodeInfo.desc) ||
                    (step.nodeInfo?.resourceId && n.resourceId === step.nodeInfo.resourceId)
                  );
                  if (matchedNode) {
                    targetX = matchedNode.bounds.centerX;
                    targetY = matchedNode.bounds.centerY;
                    addLog("success", `Found "${searchName}" at dynamical coordinates (${targetX}, ${targetY})`);
                    break;
                  }
                }
                addLog("info", `Waiting for "${searchName}" to load... (${attempt + 1}/12)`);
                await new Promise(r => setTimeout(r, 1000));
              }
            } else {
              await new Promise(r => setTimeout(r, 2000));
            }

            if (abortRef.current) break;
            addLog("command", `$ adb shell input tap ${targetX} ${targetY}`);
            await adbTap(targetX, targetY);
          
          } else if (step.action === 'type' && step.text) {
            addLog("info", `Replay Step ${i + 1}/${activeSequenceToReplay.length}: Typing text...`);
            const escapedText = escapeForAdb(step.text);
            addLog("command", `$ adb shell input text "${step.text}"`);
            await adbExecute(`input text ${escapedText}`);
          } else if (step.action === 'back') {
            addLog("info", `Replay Step ${i + 1}/${activeSequenceToReplay.length}: Pressing Back...`);
            addLog("command", `$ adb shell input keyevent 4`);
            await adbExecute(`input keyevent 4`);
          }
          
          await new Promise(r => setTimeout(r, 1500));
        }
        
        if (!abortRef.current) {
          addLog("success", "Smart saved sequence replay completed!");
          setIsRunning(false);
          return true;
        }
      } catch (e: any) {
        addLog("error", `Replay failed: ${e.message}`);
      } finally {
        setIsRunning(false);
        abortRef.current = false;
      }
      return false;
    }

    const askClaude = async (simplifiedNodes: any[], dynamicGoal: string, currentHistory: string[]) => {
      const res = await fetch('/api/ai-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey, goal: dynamicGoal, nodes: simplifiedNodes, history: currentHistory })
      });
      if (!res.ok) { const err = await res.json(); throw new Error(err.error || "Failed to fetch from AI"); }
      return res.json();
    };

    let step = 0;
    const maxSteps = 25;
    let aiHistory: string[] = [];
    let tapHistory: {x: number, y: number}[] = [];

    try {
      while (step < maxSteps && !abortRef.current) {
        step++;
        addLog("info", `--- AI Step ${step}/${maxSteps} ---`);
        if (abortRef.current) break;

        let xml = await dumpUI();
        if (!xml) throw new Error("Failed to get XML dump");

        let allNodes = parseXmlNodes(xml);
        let simplifiedNodes = allNodes
          .map(n => ({
            class: n.className.split('.').pop(),
            text: n.text || undefined,
            desc: n.contentDesc || undefined,
            resourceId: n.resourceId || undefined,
            x: n.bounds.centerX,
            y: n.bounds.centerY
          }))
          .filter(n => {
            const nodeLabel = (n.text || n.desc || n.resourceId || "").toLowerCase();
            return !nodeLabel.includes("open settings") && !nodeLabel.includes("allow");
          });

        if (abortRef.current) break;
        
        if (showVisionLogRef.current) {
          const formattedVision = simplifiedNodes.map(n => 
            `[${n.class}] ${n.resourceId ? `id:"${n.resourceId.split('/').pop()}" ` : ''}${n.text ? `text:"${n.text}" ` : ''}${n.desc ? `desc:"${n.desc}" ` : ''}at (${n.x}, ${n.y})`
          ).join(" | ");
          addLog("info", `AI Vision Data:\n  ${formattedVision}`);
        } else {
          addLog("info", `Extracted ${simplifiedNodes.length} interactive elements for Claude.`);
        }
        
        addLog("ai_thought", "Analyzing UI state with Claude...");
        let aiResponse = await askClaude(simplifiedNodes, goal, aiHistory);
        if (abortRef.current) break;
        if (aiResponse.reason) addLog("ai_thought", `Claude reasoning: ${aiResponse.reason}`);

        if (aiResponse.action === 'done') {
          addLog("info", "AI declared done.");
          setIsRunning(false);
          return true;
        }

        if (aiResponse.action === 'tap') {
          const recentTaps = tapHistory.slice(-3);
          const isStuck = recentTaps.length === 3 && recentTaps.every(t => t.x === aiResponse.x && t.y === aiResponse.y);
          if (isStuck) {
            addLog("error", "Stuck detection triggered! Forcing BACK button.");
            addLog("command", "$ adb shell input keyevent 4");
            await adbExecute("input keyevent 4");
            aiHistory.push(`Forced BACK button because I got stuck tapping (${aiResponse.x}, ${aiResponse.y}) repeatedly.`);
            if (aiHistory.length > 8) aiHistory.shift();
            tapHistory = [];
            await new Promise(r => setTimeout(r, 1500));
            continue;
          }

          tapHistory.push({ x: aiResponse.x, y: aiResponse.y });
          if (tapHistory.length > 5) tapHistory.shift();

          const targetNode = simplifiedNodes.find(n => n.x === aiResponse.x && n.y === aiResponse.y);
          const nodeName = targetNode?.text || targetNode?.desc || targetNode?.resourceId || targetNode?.class || "unknown node";
          aiHistory.push(`Tapped '${nodeName}' at (${aiResponse.x}, ${aiResponse.y})`);
          if (aiHistory.length > 8) aiHistory.shift();

          setCurrentSequence(prev => [...prev, { 
            action: 'tap', x: aiResponse.x, y: aiResponse.y, reason: aiResponse.reason,
            nodeInfo: targetNode ? { class: targetNode.class, text: targetNode.text, desc: targetNode.desc, resourceId: targetNode.resourceId } : undefined
          }]);

          addLog("command", `$ adb shell input tap ${aiResponse.x} ${aiResponse.y}`);
          await adbTap(aiResponse.x, aiResponse.y);
          for(let i=0; i<3; i++) { if (abortRef.current) break; await new Promise(r => setTimeout(r, 1000)); }

        } else if (aiResponse.action === 'type') {
          aiHistory.push(`Typed text: "${aiResponse.text}"`);
          if (aiHistory.length > 8) aiHistory.shift();
          setCurrentSequence(prev => [...prev, { action: 'type', text: aiResponse.text, reason: aiResponse.reason }]);
          addLog("command", `$ adb shell input text "${aiResponse.text}"`);
          const escapedText = escapeForAdb(aiResponse.text);
          await adbExecute(`input text ${escapedText}`);
          for(let i=0; i<3; i++) { if (abortRef.current) break; await new Promise(r => setTimeout(r, 1000)); }

        } else if (aiResponse.action === 'back') {
          aiHistory.push(`Used BACK button. Reason: ${aiResponse.reason}`);
          if (aiHistory.length > 8) aiHistory.shift();
          setCurrentSequence(prev => [...prev, { action: 'back', reason: aiResponse.reason }]);
          addLog("command", `$ adb shell input keyevent 4`);
          await adbExecute(`input keyevent 4`);
          for(let i=0; i<3; i++) { if (abortRef.current) break; await new Promise(r => setTimeout(r, 1000)); }

        } else if (aiResponse.action === 'wait') {
          aiHistory.push(`Waited. Reason: ${aiResponse.reason}`);
          if (aiHistory.length > 8) aiHistory.shift();
          addLog("info", "Waiting for 3 seconds...");
          for(let i=0; i<3; i++) { if (abortRef.current) break; await new Promise(r => setTimeout(r, 1000)); }

        } else {
          addLog("error", `Unknown action from AI: ${aiResponse.action}`);
          break;
        }
      }

      if (abortRef.current) addLog("info", "Agent manually stopped.");
      else if (step >= maxSteps) addLog("error", "AI Agent reached maximum steps without completing the goal.");
      
    } catch (err: any) {
      addLog("error", `AI Flow failed: ${err.message}`);
    } finally {
      setIsRunning(false);
      abortRef.current = false;
    }
    
    return false;
  };

  const getStepLabel = (step: SequenceStep) => {
    if (step.action === 'type') return `Type: "${step.text}"`;
    if (step.action === 'back') return `Press Back Button`;
    if (step.nodeInfo?.text) return `"${step.nodeInfo.text}"`;
    if (step.nodeInfo?.desc) return `[${step.nodeInfo.desc}]`;
    if (step.nodeInfo?.resourceId) return `ID: ${step.nodeInfo.resourceId.split('/').pop()}`;
    return `(${step.x}, ${step.y})`;
  };

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 p-6 flex flex-col">
      <header className="flex items-center justify-between pb-6 border-b border-gray-800 mb-6">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-blue-600/20 text-blue-400 rounded-lg">
            <Activity size={24} />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Real ADB Automation</h1>
            <p className="text-sm text-gray-500">Node.js + Vite Bridge</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <button onClick={testConnection} className="flex items-center gap-2 bg-gray-900 px-4 py-2 rounded-lg border border-gray-800 hover:bg-gray-800 transition">
            <Link2 size={16} className={connected ? "text-green-500" : "text-gray-500"} />
            <span className="text-sm font-medium">{connected ? 'Device Linked' : 'Connect Device'}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex flex-col max-w-6xl mx-auto w-full gap-6 min-h-0">
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-5">
          <div className="flex flex-col xl:flex-row gap-6">
            
            <div className="flex-1 flex flex-col gap-6">
              <div>
                <div className="text-gray-300 font-medium mb-4 pb-2 border-b border-gray-800 flex items-center gap-2">
                  <MonitorPlay size={16} className="text-blue-400"/>
                  Manual Device Actions
                </div>
                <div className="flex flex-wrap gap-3">
                  <button onClick={dumpUI} disabled={!connected} className="flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-white rounded-md text-sm transition">
                    <Code2 size={16} /> Dump UI Tree
                  </button>
                  <button onClick={() => setShowXmlViewer(!showXmlViewer)} className="flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded-md text-sm transition">
                    {showXmlViewer ? <EyeOff size={16} /> : <Eye size={16} />} 
                    {showXmlViewer ? "Hide UI Tree" : "Show UI Tree"}
                  </button>
                  <button onClick={handleLaunchScrcpy} disabled={!connected} className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-md text-sm transition">
                    <MonitorPlay size={16} /> Live Scrcpy View
                  </button>
                </div>
              </div>

              <div>
                <div className="text-gray-300 font-medium mb-4 pb-2 border-b border-gray-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileVideo size={16} className="text-orange-400"/>
                    Media Batch Automator
                  </div>
                  <div className="flex items-center gap-3">
                    {pushedVideoCount > 0 && (
                      <button
                        onClick={resetAllHistory}
                        className="text-gray-500 hover:text-red-400 transition flex items-center gap-1 text-xs"
                        title={`Clear all history (${pushedVideoCount} videos posted)`}
                      >
                        <Trash2 size={14} />
                        <span className="text-gray-600">{pushedVideoCount}v posted</span>
                      </button>
                    )}
                    <button onClick={scanBatches} className="text-gray-400 hover:text-white transition" title="Scan Directory">
                      <RefreshCw size={14} />
                    </button>
                  </div>
                </div>

                {batches.length === 0 ? (
                  <div className="text-xs text-gray-500 italic bg-gray-950 p-3 rounded border border-gray-800">
                    {pushedVideoCount > 0 ? "All available videos have been posted." : "No batch folders found in output dir."}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {batches.map(batch => (
                      <div key={batch.id} className="bg-gray-950 border border-gray-800 rounded-md p-3">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-sm font-mono text-orange-300">{batch.id}</span>
                          <button 
                            onClick={() => startBatchAutomation(batch)}
                            disabled={isPushingMedia || isRunning}
                            className="text-xs bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white px-3 py-1.5 rounded flex items-center gap-1.5 transition font-semibold"
                          >
                            <PlayCircle size={14} /> Automate {batch.items.length} Files
                          </button>
                        </div>
                        <div className="max-h-24 overflow-y-auto space-y-1">
                          {batch.items.map((item, idx) => (
                            <div key={idx} className="text-xs text-gray-400 flex flex-col gap-0.5 border-l-2 border-gray-800 pl-2 ml-1">
                              <span className="truncate">{item.filename}</span>
                              {item.title && <span className="text-blue-300 truncate font-semibold">Title: "{item.title}"</span>}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {uploadQueue.length > 0 && (
                  <div className="mt-3 p-3 bg-green-900/20 border border-green-900 rounded-md">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-green-400 flex items-center gap-1">
                        <Activity size={14} className="animate-pulse" /> Active Automation Queue ({uploadQueue.length})
                      </span>
                    </div>
                    <div className="max-h-32 overflow-y-auto space-y-2">
                      {uploadQueue.map((item, i) => (
                        <div key={i} className="text-xs text-gray-300 bg-gray-900/50 p-2 rounded border border-gray-800 flex flex-col gap-1">
                          <div className="text-gray-500 font-mono truncate">{i+1}. {item.filename}</div>
                          <div className="text-green-300 truncate">"{item.title}"</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex-1">
              <div className="flex items-center justify-between mb-4 pb-2 border-b border-gray-800">
                <div className="text-gray-300 font-medium flex items-center gap-2">
                  <Settings2 size={16} className="text-purple-400" />
                  General Automation
                </div>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 text-sm text-gray-400 cursor-pointer hover:text-gray-300" title="Prints raw node JSON to Terminal">
                    <input 
                      type="checkbox" 
                      checked={showVisionLog} 
                      onChange={handleVisionToggle}
                      className="rounded border-gray-700 bg-gray-900 text-blue-600 focus:ring-blue-600 focus:ring-offset-gray-900"
                    />
                    Verbose Vision Logs
                  </label>
                  <label className="flex items-center gap-2 text-sm text-gray-400 cursor-pointer hover:text-gray-300">
                    <input 
                      type="checkbox" 
                      checked={useAI} 
                      onChange={(e) => setUseAI(e.target.checked)}
                      className="rounded border-gray-700 bg-gray-900 text-purple-600 focus:ring-purple-600 focus:ring-offset-gray-900"
                    />
                    Use Claude AI
                  </label>
                </div>
              </div>
              
              <div className="space-y-3">
                {useAI ? (
                  <>
                    <div className="flex items-center gap-2 bg-gray-950 border border-gray-800 rounded-md px-3 py-2">
                      <Key size={14} className="text-gray-500" />
                      <input 
                        type="password" 
                        placeholder="sk-ant-..." 
                        value={apiKey}
                        onChange={handleApiKeyChange}
                        className="bg-transparent border-none outline-none text-sm w-full font-mono text-gray-300"
                      />
                    </div>
                    <textarea 
                      placeholder="Enter Goal" 
                      value={goal}
                      onChange={(e) => setGoal(e.target.value)}
                      className="bg-gray-950 border border-gray-800 rounded-md px-3 py-2 text-sm w-full text-gray-300 outline-none focus:border-purple-500 transition-colors resize-none h-20"
                    />
                    
                    {currentSequence.length > 0 && !isRunning && (
                      <div className="bg-blue-900/20 border border-blue-900 rounded-md p-3">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-sm text-blue-400 font-medium flex items-center gap-1"><List size={14}/> Recorded: {currentSequence.length} Steps</span>
                        </div>
                        <div className="flex gap-2 mb-3">
                          <input 
                            type="text"
                            placeholder="Name this sequence..."
                            value={sequenceName}
                            onChange={(e) => setSequenceName(e.target.value)}
                            className="flex-1 bg-gray-900 border border-gray-700 rounded px-2 py-1 text-xs text-gray-200 outline-none focus:border-blue-500"
                          />
                          <button onClick={saveSequence} className="text-xs bg-blue-600 hover:bg-blue-500 text-white px-3 py-1 rounded flex items-center gap-1 transition shrink-0">
                            <Save size={12} /> Save to Disk
                          </button>
                        </div>
                        <div className="text-xs text-gray-400 max-h-20 overflow-y-auto space-y-1">
                          {currentSequence.map((s, i) => (
                            <div key={i} className="truncate flex items-center gap-2">
                              <span className="text-gray-600">Step {i+1}:</span> {s.action === 'tap' ? 'Tap' : 'Action'} {getStepLabel(s)}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="bg-gray-950 border border-gray-800 rounded-md p-3 text-sm text-gray-400 font-mono flex flex-col gap-3">
                    <div className="text-gray-300 font-sans flex items-center gap-2">
                      <Folder size={14} className="text-emerald-500" />
                      Load Saved Sequence (.json)
                    </div>
                    {availableSequences.length === 0 ? (
                      <div className="text-gray-600 italic font-sans text-xs">No sequences found in ./saved_sequences</div>
                    ) : (
                      <select 
                        value={selectedSequenceName}
                        onChange={(e) => setSelectedSequenceName(e.target.value)}
                        className="w-full bg-gray-900 border border-gray-700 text-gray-200 text-sm rounded px-3 py-2 outline-none focus:border-emerald-500 font-sans"
                      >
                        {availableSequences.map(seq => (
                          <option key={seq.name} value={seq.name}>{seq.name}.json ({seq.data.length} steps)</option>
                        ))}
                      </select>
                    )}
                    {selectedSequenceName && availableSequences.find(s => s.name === selectedSequenceName) && (
                      <div className="space-y-1 max-h-32 overflow-y-auto mt-2 border-t border-gray-800 pt-2">
                        <div className="text-purple-400 text-xs">0. Open TikTok (Auto)</div>
                        {availableSequences.find(s => s.name === selectedSequenceName)?.data.map((step, i) => (
                          <div key={i} className="truncate text-xs">
                            {i+1}. Wait for & {step.action === 'type' ? 'Type' : 'Tap'} <span className="text-emerald-400">{getStepLabel(step)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex gap-2">
                  <button 
                    onClick={() => runAgent()} 
                    disabled={isRunning || !connected || (useAI && !apiKey && !uploadQueue.length) || (!useAI && !selectedSequenceName && !uploadQueue.length) || isPushingMedia} 
                    className={`flex-1 flex items-center justify-center gap-2 px-4 py-2 disabled:opacity-50 text-white rounded-md font-medium text-sm transition ${useAI ? 'bg-purple-600 hover:bg-purple-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}
                  >
                    {useAI ? <Bot size={16} /> : <Play size={16} />}
                    {isRunning ? "Running..." : (useAI ? "Run Goal" : "Replay Sequence")}
                  </button>
                  {isRunning && (
                    <button 
                      onClick={stopAgent}
                      className="flex-none flex items-center justify-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-md font-medium text-sm transition shadow-lg"
                    >
                      <Square size={16} /> Stop
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className={`flex-1 grid grid-cols-1 ${showXmlViewer ? 'xl:grid-cols-2' : ''} gap-6 min-h-[400px]`}>
            <TerminalLog logs={logs} />
            {showXmlViewer && <XmlViewer xmlData={xmlData} onTapNode={handleInteractiveTap} />}
          </div>
        </div>
      </div>
    </div>
  );
}