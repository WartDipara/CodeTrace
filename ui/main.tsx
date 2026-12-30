import { formatCount } from './text.js';
import messages from './en.json' with { type: 'json' };
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Icon } from './Icon';
import { mountEditor } from './editor';
import { Workspace } from './Workspace';
import { ProjectPreview, LocalPicker } from './Projects';
import { desktop, isMac, createClient } from './transport';
import type { Diagnostic, Listener, Picker, Preview, Snapshot } from './contracts';
import type { NodeTab, Outline } from './view';
import logo from '../desktop/icon.png';
import './style.css';

function Stats({ snapshot }: { snapshot: Snapshot }) {
  const s = snapshot.stats;
  const counters = [
    formatCount(s.folder, messages.folderCount),
    formatCount(Object.keys(s.languages).length, messages.languageCount),
    formatCount(s.script + s.go, messages.codeFileCount),
  ];
  if (s.scene || s.prefab) {
    counters.push(
      formatCount(s.scene, messages.scenes),
      formatCount(s.prefab, messages.prefabs),
      formatCount(s.node, messages.nodes),
      formatCount(s.component, messages.component.toLowerCase()),
    );
  }
  return counters.join(' \u00b7 ');
}
function Studio() {
  const editor = useRef<ReturnType<typeof mountEditor> | null>(null);
  const [outline, setOutline] = useState<Outline>({ rows: [] });
  const [tabs, setTabs] = useState<NodeTab[]>([]);
  const [data, setData] = useState<Snapshot | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [progress, setProgress] = useState('');
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [recents, setRecents] = useState<string[]>([]);
  const [picker, setPicker] = useState<Picker | null>(null);
  const recentDialog = useRef<HTMLDialogElement>(null);
  const fail = useCallback((text: string) => {
    setProgress('');
    editor.current?.dialog(messages.analysisFailure, text);
  }, []);
  const client = useMemo(() => createClient(setPicker, fail), [fail]);
  const { run } = client;
  const jump = useCallback((d: Diagnostic) => editor.current?.jumpIssue(d), []);
  useLayoutEffect(() => {
    const instance = mountEditor({ run, onOutline: setOutline, onTabs: setTabs });
    editor.current = instance;
    let loaded = false;
    const receive: Listener = (...event) => {
      const [type, value] = event;
      if (type === 'progress') {
        setProgress(value);
        return;
      }
      if (type === 'notice') {
        setNotice(value);
        return;
      }
      if (type === 'recents') {
        setRecents(value);
        return;
      }
      setProgress('');
      if (type === 'cancelled') {
        setNotice(messages.cancelled);
        return;
      }
      if (type === 'preview') {
        setPreview(value);
        return;
      }
      if (type === 'failed') {
        const text = [value.folder, value.message].filter(Boolean).join('\n');
        if (!value.preview && loaded) setFailure(text);
        fail(text + (loaded ? '\n\n' + messages.preservedResult : '\n\n' + messages.selectAgain));
        return;
      }
      if (type === 'ready') {
        setFailure('');
        setPreview(null);
        setData(value);
        setRecents(value.recents);
        loaded = true;
        instance.init(value);
        if (!value.reportPath) setNotice(messages.reportError);
      }
    };
    const unsubscribe = client.listen(receive);
    void run('init');
    return () => {
      unsubscribe();
      instance.dispose();
      editor.current = null;
    };
  }, [client, fail, run]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  const recentItems = recents.map((path, index) => (
    <button
      key={path}
      className="item"
      title={path}
      onClick={() => {
        recentDialog.current?.close();
        void run('recent', index);
      }}
    >
      <Icon name="folder-open" />
      <span className="ell">{path}</span>
    </button>
  ));
  const project = data?.roots.map((r) => r.title).join(' + ');
  const saved = !!data?.reportPath;
  return (
    <>
      <header>
        <img src={logo} className="logo" alt="" />
        <strong>
          CodeTrace <em>Studio</em>
        </strong>
        <div className="divider" />
        <button
          id="recent"
          title={messages.recentProjects}
          onClick={() => (recents.length ? recentDialog.current?.showModal() : run('pick'))}
        >
          <Icon name="folder-open" />
          <span id="projectName" title={data?.roots.map((p) => p.path).join('\n')}>
            {project || messages.selectProject}
          </span>
          <Icon name="chevron-down" />
        </button>
        <span id="version">
          {data
            ? data.roots.length > 1
              ? data.roots.length + (' ' + messages.projectCount)
              : data.nodes[0]?.scope
            : !desktop
              ? messages.localWeb
              : ''}
        </span>
        <div className="grow" />
        <button id="loadWorkspace" title={messages.openManifest} onClick={() => run('loadWorkspace')}>
          <Icon name="folder-input" />
          {messages.openWorkspace}
        </button>
        <button id="manage" hidden={!data} onClick={() => run('preview')}>
          <Icon name="folder-tree" />
          {messages.workspace}
        </button>
        <button
          id="refresh"
          className="icon"
          title={messages.refresh}
          disabled={!data}
          onClick={() => run('rescan')}
        >
          <Icon name="refresh-cw" />
        </button>
        <button id="open" onClick={() => run('pick')}>
          <Icon name="folder-plus" />
          {messages.addProject}
        </button>
      </header>
      <Workspace {...{ tabs, outline, data, failure, run, jump }} />
      <footer className="row">
        <button
          id="diagnostics"
          className={failure ? 'stale' : ''}
          onClick={() => data && editor.current?.dock('issueDock')}
        >
          <Icon name="activity" />
          <span id="status">
            {!data
              ? messages.waiting
              : failure
                ? messages.stale
                : messages.indexed +
                  ' ' +
                  formatCount(data.nodes.length, messages.itemCount) +
                  ' / ' +
                  formatCount(data.edges.length, messages.relations)}
          </span>
        </button>
        <span id="stats">{data && <Stats snapshot={data} />}</span>
        <div className="grow" />
        <span id="snapshot">
          {data &&
            messages.diagnostics +
              ' ' +
              data.issues.length +
              (' / ' + messages.snapshot + ' ') +
              data.hash.slice(0, 8)}
        </span>
        <button
          id="report"
          hidden={!data}
          className={saved ? '' : 'error'}
          title={data?.reportPath || data?.reportError || messages.reportUnavailable}
          onClick={() => editor.current?.dock('reportDock')}
        >
          <Icon name="file-json" />
          <span>{saved ? messages.report : messages.reportNotSaved}</span>
        </button>
        <button id="help" title={messages.helpHint} onClick={() => editor.current?.help()}>
          <Icon name="circle-help" />
          {messages.help}
        </button>
      </footer>
      <div id="welcome" hidden={!!data}>
        <img src={logo} alt="" />
        <h1>CodeTrace Studio</h1>
        <p>{messages.tagline}</p>
        <button id="start" className="primary" onClick={() => run('pick')}>
          <Icon name="folder-open" />
          {messages.importFolder}
        </button>
        <span>
          C &middot; C++ &middot; C# &middot; Lua &middot; Go &middot; TypeScript &middot; JavaScript &middot;
          Python &middot; Java
        </span>
        <div id="recentList">{recentItems}</div>
      </div>
      <ProjectPreview
        data={preview}
        run={run}
        discard={() => {
          setPreview(null);
          void run('discard');
        }}
      />
      <div id="progress" hidden={!progress}>
        <div>
          <span className="spinner" />
          <strong id="loading">{progress}</strong>
          <button id="cancel" onClick={() => run('cancel')}>
            {messages.cancel}
          </button>
        </div>
      </div>
      <dialog id="modal">
        <div className="row title">
          <strong id="modalTitle" />
          <div className="grow" />
          <button className="icon" id="dismiss">
            <Icon name="x" />
          </button>
        </div>
        <div id="dialogContent" />
      </dialog>
      <dialog ref={recentDialog}>
        <div className="row title">
          <strong>{messages.recentProjects}</strong>
          <div className="grow" />
          <button className="icon" onClick={() => recentDialog.current?.close()} title={messages.close}>
            <Icon name="x" />
          </button>
        </div>
        <div className="history-list">{recentItems}</div>
      </dialog>
      {picker && (
        <LocalPicker
          picker={picker}
          close={() => setPicker(null)}
          confirm={(path) => {
            setPicker(null);
            void client.confirm(picker, path);
          }}
        />
      )}
      <div id="notice" role="status" hidden={!notice}>
        {notice}
      </div>
    </>
  );
}

document.body.dataset.host = desktop ? (isMac ? 'mac' : 'desktop') : 'web';
createRoot(document.getElementById('root')!).render(<Studio />);
