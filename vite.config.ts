import { defineConfig } from "vite";
import dyadComponentTagger from "@dyad-sh/react-vite-component-tagger";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { exec } from "child_process";
import fs from "fs";

const SCRCPY_DIR = path.resolve(__dirname, 'scrcpy-win64-v4.0');
const ADB_CMD = `"${path.join(SCRCPY_DIR, 'adb')}"`;
const SCRCPY_CMD = `"${path.join(SCRCPY_DIR, 'scrcpy.exe')}"`;
const SEQUENCES_DIR = path.resolve(__dirname, 'saved_sequences');
const PUSHED_HISTORY_FILE = path.resolve(__dirname, 'pushed_batches_history.json');
const PUSHED_VIDEOS_FILE = path.resolve(__dirname, 'pushed_videos_history.json');

// Load machine-specific config from local.config.json (gitignored)
let REMOTION_OUT_DIR = '';
const localConfigPath = path.resolve(__dirname, 'local.config.json');
if (fs.existsSync(localConfigPath)) {
  try {
    const localConfig = JSON.parse(fs.readFileSync(localConfigPath, 'utf-8'));
    REMOTION_OUT_DIR = localConfig.remotionOutDir || '';
  } catch (e) {
    console.warn('[vite] Could not parse local.config.json:', e);
  }
}
if (!REMOTION_OUT_DIR) {
  console.warn('[vite] WARNING: remotionOutDir not set in local.config.json. Batch scanning will not work.');
  console.warn('[vite] Copy local.config.example.json to local.config.json and fill in your Remotion output path.');
}

const readJsonArray = (filePath: string): string[] => {
  try {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf-8').trim();
      if (content) return JSON.parse(content);
    }
  } catch (e) {
    console.error(`Failed to read ${filePath}`, e);
  }
  return [];
};

const adbMiddleware = () => ({
  name: 'adb-api',
  configureServer(server: any) {
    server.middlewares.use((req: any, res: any, next: any) => {
      if (!req.url?.startsWith('/api/')) return next();
      const pathname = req.url.split('?')[0];

      // --- Batch History Lock File Endpoints ---
      if (pathname === '/api/pushed-batches') {
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ ids: readJsonArray(PUSHED_HISTORY_FILE) }));
        }

        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk: any) => { body += chunk.toString(); });
          req.on('end', () => {
            try {
              const { id } = JSON.parse(body);
              let currentIds = readJsonArray(PUSHED_HISTORY_FILE);
              if (currentIds.length >= 10) currentIds = [];
              if (id && !currentIds.includes(id)) {
                currentIds.push(id);
                fs.writeFileSync(PUSHED_HISTORY_FILE, JSON.stringify(currentIds, null, 2));
              }
              res.setHeader('Content-Type', 'application/json');
              return res.end(JSON.stringify({ success: true, ids: currentIds }));
            } catch (e: any) {
              res.statusCode = 500;
              return res.end(JSON.stringify({ error: e.message }));
            }
          });
          return;
        }

        if (req.method === 'DELETE') {
          try {
            fs.writeFileSync(PUSHED_HISTORY_FILE, JSON.stringify([], null, 2));
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({ success: true, ids: [] }));
          } catch (e: any) {
            res.statusCode = 500;
            return res.end(JSON.stringify({ error: e.message }));
          }
        }
      }

      // --- Video History Lock File Endpoints ---
      if (pathname === '/api/pushed-videos') {
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ filenames: readJsonArray(PUSHED_VIDEOS_FILE) }));
        }

        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk: any) => { body += chunk.toString(); });
          req.on('end', () => {
            try {
              const { filename } = JSON.parse(body);
              const current = readJsonArray(PUSHED_VIDEOS_FILE);
              if (filename && !current.includes(filename)) {
                current.push(filename);
                fs.writeFileSync(PUSHED_VIDEOS_FILE, JSON.stringify(current, null, 2));
              }
              res.setHeader('Content-Type', 'application/json');
              return res.end(JSON.stringify({ success: true, filenames: current }));
            } catch (e: any) {
              res.statusCode = 500;
              return res.end(JSON.stringify({ error: e.message }));
            }
          });
          return;
        }

        if (req.method === 'DELETE') {
          try {
            fs.writeFileSync(PUSHED_VIDEOS_FILE, JSON.stringify([], null, 2));
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({ success: true, filenames: [] }));
          } catch (e: any) {
            res.statusCode = 500;
            return res.end(JSON.stringify({ error: e.message }));
          }
        }
      }

      // --- Media Batch Scanning ---
      if (pathname === '/api/scan-batches' && req.method === 'GET') {
        try {
          if (!REMOTION_OUT_DIR || !fs.existsSync(REMOTION_OUT_DIR)) {
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({ batches: [], error: `Remotion output directory not configured or not found. Set remotionOutDir in local.config.json` }));
          }

          const pushedVideoFilenames = readJsonArray(PUSHED_VIDEOS_FILE);
          const batches: any[] = [];
          const itemsInDir = fs.readdirSync(REMOTION_OUT_DIR);
          
          for (const item of itemsInDir) {
            if (item.startsWith('batch_')) {
              const bPath = path.join(REMOTION_OUT_DIR, item);
              if (fs.statSync(bPath).isDirectory()) {
                const files = fs.readdirSync(bPath);
                const videos = files.filter(f => f.endsWith('.mp4'));
                
                const batchItems = videos
                  .filter(vid => !pushedVideoFilenames.includes(vid))
                  .map(vid => {
                    const baseName = vid.replace('.mp4', '');
                    const txtName = baseName + '.txt';
                    let title = '';
                    if (files.includes(txtName)) {
                      title = fs.readFileSync(path.join(bPath, txtName), 'utf-8').trim();
                    }
                    return { filename: vid, localVideoPath: path.join(bPath, vid), title };
                  });

                if (batchItems.length > 0) {
                  batches.push({ id: item, items: batchItems });
                }
              }
            }
          }
          
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ batches }));
        } catch (e: any) {
          res.statusCode = 500; res.end(JSON.stringify({ error: e.message }));
        }
        return;
      }

      // --- Media Pushing & Deletion ---
      if (pathname === '/api/push-video' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk: any) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { localVideoPath, filename } = JSON.parse(body);
            const remotePath = `/sdcard/Movies/${filename}`;
            
            exec(`${ADB_CMD} shell pm clear com.android.providers.media`, () => {
              exec(`${ADB_CMD} push "${localVideoPath}" "${remotePath}"`, (err) => {
                if (err) { res.statusCode = 500; return res.end(JSON.stringify({ error: err.message })); }
                setTimeout(() => {
                  exec(`${ADB_CMD} shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://${remotePath}`, () => {
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify({ success: true, remotePath }));
                  });
                }, 1000);
              });
            });
          } catch(e: any) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
        });
        return;
      }

      if (pathname === '/api/delete-video' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk: any) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { filename } = JSON.parse(body);
            const remotePath = `/sdcard/Movies/${filename}`;
            exec(`${ADB_CMD} shell rm "${remotePath}"`, (err) => {
              if (err) { res.statusCode = 500; return res.end(JSON.stringify({ error: err.message })); }
              exec(`${ADB_CMD} shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://${remotePath}`, () => {
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ success: true }));
              });
            });
          } catch(e: any) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
        });
        return;
      }

      // --- Paste Caption via Clipboard ---
      if (pathname === '/api/paste-caption' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk: any) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { text } = JSON.parse(body);
            const remoteTmpPath = '/sdcard/caption_tmp.txt';
            const localTmpPath = path.resolve('./caption_tmp.txt');

            fs.writeFileSync(localTmpPath, text, 'utf-8');

            exec(`${ADB_CMD} push "${localTmpPath}" "${remoteTmpPath}"`, (err) => {
              if (err) { res.statusCode = 500; return res.end(JSON.stringify({ error: err.message })); }

              exec(`${ADB_CMD} shell "am broadcast -a clipper.set -e text \"$(cat ${remoteTmpPath})\""`, (err2) => {
                fs.unlink(localTmpPath, () => {});
                exec(`${ADB_CMD} shell rm "${remoteTmpPath}"`, () => {});

                if (err2) {
                  res.statusCode = 500;
                  return res.end(JSON.stringify({ error: err2.message }));
                }

                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ success: true }));
              });
            });
          } catch(e: any) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
        });
        return;
      }

      if (pathname === '/api/start-scrcpy') {
        exec(`${SCRCPY_CMD} --window-title "TikTok Auto Poster - Live View" --max-size 1024`, (err) => {
          if (err) console.error("Scrcpy failed to start:", err);
        });
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ status: 'launched' }));
        return;
      }

      if (pathname === '/api/dump-xml') {
        const remotePath = '/sdcard/window_dump.xml';
        const localPath = path.resolve('./window_dump.xml');
        exec(`${ADB_CMD} shell uiautomator dump ${remotePath}`, (err) => {
          if (err) { res.statusCode = 500; return res.end(JSON.stringify({ error: err.message })); }
          exec(`${ADB_CMD} pull ${remotePath} ${localPath}`, (err2) => {
            if (err2) { res.statusCode = 500; return res.end(JSON.stringify({ error: err2.message })); }
            try {
              const xml = fs.readFileSync(localPath, 'utf8');
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ xml }));
            } catch (e: any) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
          });
        });
        return;
      }

      if (pathname === '/api/screenshot') {
        const remotePath = '/sdcard/screen.png';
        const localPath = path.resolve('./screen.png');
        exec(`${ADB_CMD} shell screencap -p ${remotePath}`, (err) => {
          if (err) { res.statusCode = 500; return res.end(JSON.stringify({ error: err.message })); }
          exec(`${ADB_CMD} pull ${remotePath} ${localPath}`, (err2) => {
            if (err2) { res.statusCode = 500; return res.end(JSON.stringify({ error: err2.message })); }
            try {
              const img = fs.readFileSync(localPath);
              res.setHeader('Content-Type', 'image/png');
              res.end(img);
            } catch (e: any) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
          });
        });
        return;
      }

      if (pathname === '/api/adb-execute' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk: any) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { command } = JSON.parse(body || '{}');
            exec(`${ADB_CMD} shell ${command}`, (err, stdout, stderr) => {
              if (err) { res.statusCode = 500; return res.end(JSON.stringify({ error: err.message, stderr })); }
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ output: stdout || stderr }));
            });
          } catch (e) { res.statusCode = 400; res.end(JSON.stringify({ error: 'Invalid JSON body' })); }
        });
        return;
      }

      if (pathname === '/api/sequences' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk: any) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            if (!fs.existsSync(SEQUENCES_DIR)) fs.mkdirSync(SEQUENCES_DIR, { recursive: true });
            const { name, sequence } = JSON.parse(body);
            if (!name || !sequence) return res.status(400).end(JSON.stringify({ error: 'Missing name or sequence' }));
            
            const safeName = name.replace(/[^a-z0-9-_]/gi, '_').toLowerCase();
            const filePath = path.join(SEQUENCES_DIR, `${safeName}.json`);
            fs.writeFileSync(filePath, JSON.stringify(sequence, null, 2));
            
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: true, name: safeName }));
          } catch(e: any) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
        });
        return;
      }

      if (pathname === '/api/sequences' && req.method === 'GET') {
        try {
          if (!fs.existsSync(SEQUENCES_DIR)) fs.mkdirSync(SEQUENCES_DIR, { recursive: true });
          const files = fs.readdirSync(SEQUENCES_DIR).filter(f => f.endsWith('.json'));
          const sequences = files.map(f => {
            const data = JSON.parse(fs.readFileSync(path.join(SEQUENCES_DIR, f), 'utf-8'));
            return { name: f.replace('.json', ''), data };
          });
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ sequences }));
        } catch(e: any) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
        return;
      }

      if (pathname === '/api/ai-action' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk: any) => { body += chunk.toString(); });
        req.on('end', async () => {
          try {
            const { apiKey, goal, nodes, history } = JSON.parse(body || '{}');
            if (!apiKey) return res.status(400).end(JSON.stringify({ error: 'Missing Anthropic API Key' }));

            let prompt = `You are an autonomous Android UI agent.\nGoal: ${goal}\n\n`;
            
            if (history && history.length > 0) {
              prompt += `Previous actions taken (DO NOT repeat these if they did not work): ${history.join(' -> ')}\n`;
              prompt += `If you are stuck on a permissions dialog or a dead end, use a 'back' keyevent instead.\n\n`;
            }

            prompt += `Here is a simplified JSON array of the current interactive UI elements on the screen. Each element has its center coordinates (x, y) provided.\n`;
            prompt += `${JSON.stringify(nodes, null, 2)}\n\n`;
            
            prompt += `Analyze the elements and decide the SINGLE next action to progress towards the goal.
After tapping the Post button, you MUST wait for the upload to complete. TikTok will show an uploading/processing progress screen. Keep using the "wait" action until you no longer see any upload progress indicators and the screen has returned to the main For You feed. Only THEN output "done". If you still see a Post button, caption field, or any progress bar — do NOT output "done".

Respond ONLY with a valid JSON object in this exact format, with no other markdown or text:
{"action": "tap", "x": 123, "y": 456, "reason": "I found the profile button and I am clicking it."}
OR
{"action": "type", "text": "Hello world", "reason": "Typing the caption into the text field."}
OR
{"action": "back", "reason": "Stuck on a dialog, pressing back."}
OR
{"action": "done", "reason": "The goal has been achieved."}
OR
{"action": "wait", "reason": "Loading in progress, waiting."}`;

            const response = await fetch('https://api.anthropic.com/v1/messages', {
              method: 'POST',
              headers: {
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
                'content-type': 'application/json'
              },
              body: JSON.stringify({
                model: 'claude-sonnet-4-5',
                max_tokens: 300,
                messages: [{ role: 'user', content: prompt }]
              })
            });

            const data = await response.json();
            if (data.error) throw new Error(data.error.message);

            const text = data.content[0].text;
            const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();
            
            res.setHeader('Content-Type', 'application/json');
            res.end(jsonStr);
          } catch (e: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Endpoint not found' }));
    });
  }
});

export default defineConfig(() => ({
  server: { host: "::", port: 8080 },
  plugins: [dyadComponentTagger(), react(), adbMiddleware()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
}));