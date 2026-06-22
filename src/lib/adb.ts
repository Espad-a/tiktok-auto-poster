export const adbExecute = async (command: string) => {
  const res = await fetch('/api/adb-execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command })
  });
  if (!res.ok) {
    const error = await res.json();
    throw new Error(error.error || 'Failed to execute command');
  }
  return res.json();
};

export const adbDumpXml = async () => {
  const res = await fetch('/api/dump-xml');
  if (!res.ok) throw new Error('Failed to dump XML');
  const data = await res.json();
  return data.xml;
};

export const adbTap = async (x: number, y: number) => {
  return adbExecute(`input tap ${x} ${y}`);
};

export const adbSwipe = async (x1: number, y1: number, x2: number, y2: number, duration = 300) => {
  return adbExecute(`input swipe ${x1} ${y1} ${x2} ${y2} ${duration}`);
};

export const startScrcpy = async () => {
  const res = await fetch('/api/start-scrcpy');
  if (!res.ok) throw new Error('Failed to launch scrcpy');
  return res.json();
};

export const pasteCaption = async (text: string) => {
  const res = await fetch('/api/paste-caption', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text })
  });
  if (!res.ok) {
    const error = await res.json();
    throw new Error(error.error || 'Failed to paste caption');
  }
  return res.json();
};

export const parseBounds = (boundsStr: string) => {
  const match = boundsStr.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!match) return null;
  const [, x1, y1, x2, y2] = match.map(Number);
  return {
    x1, y1, x2, y2,
    centerX: Math.floor((x1 + x2) / 2),
    centerY: Math.floor((y1 + y2) / 2)
  };
};

export const parseXmlNodes = (xml: string) => {
  if (!xml) return [];
  const nodes: any[] = [];
  const regex = /<node ([^>]+)>/g;
  let match;
  
  while ((match = regex.exec(xml)) !== null) {
    const attrsStr = match[1];
    
    const getAttr = (name: string) => {
      const m = attrsStr.match(new RegExp(`${name}="([^"]*)"`));
      return m ? m[1] : '';
    };

    const bounds = getAttr('bounds');
    const className = getAttr('class');
    const text = getAttr('text');
    const contentDesc = getAttr('content-desc');
    const resourceId = getAttr('resource-id');
    const clickable = getAttr('clickable') === 'true';

    // Include the node if it's clickable, has text, has description, OR has a resource ID
    if (bounds && bounds !== '[0,0][0,0]' && (clickable || text || contentDesc || resourceId)) {
      const parsedBounds = parseBounds(bounds);
      if (parsedBounds) {
        nodes.push({
          bounds: parsedBounds,
          className,
          text,
          contentDesc,
          resourceId,
          clickable,
        });
      }
    }
  }
  return nodes;
};