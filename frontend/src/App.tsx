import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import markup from './legacy/markup.html?raw';
import { startApi, sudokuApi } from './api';
import { sudokuUi } from './ui-store';
import { GameUi, SaveStatus } from './components/GameUi';
import { startGame } from './legacy/game.js';

type Phase = 'connecting' | 'error' | 'ready';

export function App() {
  const [phase, setPhase] = useState<Phase>('connecting');
  const [message, setMessage] = useState('正在连接游戏服务器…');
  const mount = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useLayoutEffect(() => {
    if (phase !== 'ready' || started.current) return;
    try {
      if (!mount.current) throw new Error('游戏页面未能加载，请重新打开');
      mount.current.innerHTML = markup;
      started.current = true;
      startGame();
    } catch (error) {
      setMessage((error as Error).message || '游戏未能加载，请重新打开');
      setPhase('error');
    }
  }, [phase]);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        await startApi();
        if (disposed) return;
        window.SudokuApi = sudokuApi;
        window.SudokuUi = sudokuUi;
        setPhase('ready');
      } catch (error) {
        if (!disposed) {
          setMessage((error as Error).message || '连接数据库服务失败，请确认服务器已启动，再重新打开游戏。');
          setPhase('error');
        }
      }
    })();
    return () => { disposed = true; };
  }, []);

  return phase === 'ready'
    ? <><div id="legacy-mount" ref={mount} /><GameUi /><SaveStatus /></>
    : <div className="launch-screen" role={phase === 'error' ? 'alert' : 'status'}>
        <div className="launch-card">
          <div className="launch-icon">{phase === 'error' ? '🔌' : '🧩'}</div>
          <h1>数独世界</h1>
          <p>{message}</p>
          {phase === 'error' && <button onClick={() => window.location.reload()}>重新连接</button>}
        </div>
      </div>;
}

