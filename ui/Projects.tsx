import { formatCount } from './text.js';
import messages from './en.json' with { type: 'json' };
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';
import { languages, type Preview, type Run, type Picker, type Listing } from './contracts';
import { browse } from './transport';

const kindNames = { creator: 'Cocos Creator', go: messages.goModule, folder: messages.directoryStructure };
function Tree({ data }: { data: Preview }) {
  const many = data.roots.length > 1;
  const [expanded, setExpanded] = useState(
    () => new Set(['workspace', ...(many ? [] : data.roots.map((r) => r.id))]),
  );
  const rows = useMemo(() => {
    const items: React.ReactNode[] = [];
    function entry(
      id: string,
      name: string,
      depth: number,
      folder: boolean,
      skip: boolean,
      note = '',
      main = false,
    ) {
      const open = expanded.has(id);
      const symbol = id === 'workspace' ? 'network' : folder ? (open ? 'folder-open' : 'folder') : 'file';
      items.push(
        <button
          key={id}
          className={'item' + (main ? ' group' : '') + (skip ? ' skip' : '')}
          style={{ paddingLeft: 10 + depth * 19 }}
          disabled={!folder || skip}
          onClick={() => {
            const next = new Set(expanded);
            if (open) next.delete(id);
            else next.add(id);
            setExpanded(next);
          }}
        >
          <span className="twist">
            {folder && !skip && <Icon name={open ? 'chevron-down' : 'chevron-right'} />}
          </span>
          <Icon name={symbol} color={!main && folder && !skip ? '#daba80' : undefined} />
          <span className="ell">{name}</span>
          <span className="small">{skip ? messages.skip : note}</span>
        </button>,
      );
    }
    if (many) entry('workspace', messages.workspace, 0, true, false, messages.virtualRoot, true);
    if (!many || expanded.has('workspace'))
      for (const r of data.roots) {
        entry(
          r.id,
          r.title,
          many ? 1 : 0,
          true,
          false,
          many ? kindNames[r.kind] : messages.rootDirectory,
          true,
        );
        if (!expanded.has(r.id)) continue;
        const visible = new Set(['']);
        for (const e of r.entries) {
          const parts = e.path.split('/'),
            name = parts.pop()!;
          if (!visible.has(parts.join('/'))) continue;
          const id = r.id + '/' + e.path;
          entry(id, name, parts.length + (many ? 2 : 1), e.dir, e.skip);
          if (expanded.has(id)) visible.add(e.path);
        }
      }
    return items;
  }, [expanded, data, many]);
  return <div id="outline">{rows}</div>;
}

export function ProjectPreview({
  data,
  run,
  discard,
}: {
  data: Preview | null;
  run: Run;
  discard: () => void;
}) {
  const roots = data?.roots ?? [],
    many = roots.length > 1;
  return (
    <section id="preview" hidden={!data}>
      {data && (
        <div className="setup">
          <div className="row setupTitle">
            <div>
              <div className="eyebrow">WORKSPACE</div>
              <h1>{messages.preview}</h1>
            </div>
            <div className="grow" />
            <button id="saveWorkspace" disabled={!roots.length} onClick={() => run('saveWorkspace')}>
              <Icon name="save" />
              {messages.saveWorkspace}
            </button>
            <button id="append" onClick={() => run('pick')}>
              <Icon name="folder-plus" />
              {messages.addMore}
            </button>
          </div>
          <div className="previewBody">
            <Tree key={JSON.stringify(roots.map((p) => p.id))} data={data} />
            <div className="sideInfo">
              <div className="eyebrow">{messages.analysisRoot}</div>
              <div id="rootName">
                {many ? messages.workspaceRoot : roots[0]?.title || messages.noProjects}
              </div>
              <div id="rootDetail">
                {many
                  ? messages.projectCountPrefix + ' ' + roots.length + (' ' + messages.rootExplanation)
                  : roots.length
                    ? messages.singleRoot
                    : messages.emptyRoot}
              </div>
              <hr />
              <div className="eyebrow">{messages.projectDirectories}</div>
              <div id="projects">
                {roots.map((p, i) => (
                  <div key={p.id}>
                    <div className="row">
                      <Icon name="folder" />
                      <strong>{p.title}</strong>
                      <div className="grow" />
                      <button
                        className="icon"
                        title={messages.removeProject}
                        onClick={() => run('remove', i)}
                      >
                        <Icon name="x" />
                      </button>
                    </div>
                    <div className="small">{p.path}</div>
                    <div className="small">
                      {kindNames[p.kind]} &middot;{' '}
                      {formatCount(p.entries.filter((e) => !e.dir && !e.skip).length, messages.fileCount)}
                    </div>
                    <div className="languages">
                      {Object.entries(p.languages).map(([k, count]) => (
                        <span key={k}>
                          {languages[k]} {count}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="row bottom">
            <span>{messages.removeNote}</span>
            <div className="grow" />
            <button id="discard" onClick={discard}>
              {messages.cancel}
            </button>
            <button id="scan" className="primary" disabled={!roots.length} onClick={() => run('scan')}>
              <Icon name="workflow" />
              {messages.startAnalysis}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

const titles = {
  pick: messages.pickDirectory,
  loadWorkspace: messages.openWorkspace,
  saveWorkspace: messages.saveWorkspace,
  exportReport: messages.exportReport,
};
let previousFolder = '';
export function LocalPicker({
  picker,
  close,
  confirm,
}: {
  picker: Picker;
  close: () => void;
  confirm: (path: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState('');
  const [folder, setFolder] = useState(previousFolder);
  const [name, setName] = useState(
    picker.kind === 'saveWorkspace'
      ? 'workspace.ctstudio'
      : picker.kind === 'exportReport'
        ? 'analysis.relations.json'
        : '',
  );
  const dirOnly = picker.kind === 'pick';
  const sequence = useRef(0);
  async function list(folder: string) {
    const ticket = ++sequence.current;
    try {
      const data = await browse(folder, picker.kind);
      if (ticket !== sequence.current) return;
      previousFolder = data.folder;
      setListing(data);
      setError('');
      setFolder(data.folder);
    } catch (e) {
      if (ticket === sequence.current) setError(String(e));
    }
  }
  useEffect(() => {
    dialog.current!.showModal();
    void list(previousFolder);
    return () => {
      sequence.current++;
    };
  }, []);
  function choose() {
    const dir = folder.trim();
    if (!dir) return;
    if (dirOnly) {
      confirm(dir);
      return;
    }
    const file = name.trim();
    if (!file) return;
    const absolute = /^([A-Za-z]:[\\/]|\/)/.test(file);
    confirm(absolute ? file : dir.replace(/[\\/]$/, '') + (listing?.separator ?? '/') + file);
  }
  return (
    <dialog id="localPicker" ref={dialog} onCancel={close}>
      <div className="row title">
        <strong>{titles[picker.kind]}</strong>
        <div className="grow" />
        <button className="icon" onClick={close} title={messages.close}>
          <Icon name="x" />
        </button>
      </div>
      <div className="row path-field">
        <button
          title={messages.parentFolder}
          disabled={!listing || listing.parent === listing.folder}
          onClick={() => list(listing!.parent)}
        >
          <Icon name="arrow-up" />
        </button>
        <input
          id="localPath"
          aria-label={messages.localFolder}
          value={folder}
          onChange={(e) => {
            sequence.current++;
            setFolder(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void list(folder);
          }}
          placeholder={messages.localPathPlaceholder}
        />
        <button onClick={() => list(folder)}>{messages.goTo}</button>
      </div>
      <div className="folder-list">
        {error && <div role="alert">{error}</div>}
        {listing &&
          [...listing.files, ...listing.directories].map((f, i) => {
            const file = i < listing.files.length;
            const base = f.split(listing.separator).pop()!;
            return (
              <button key={f} className="item" onClick={() => (file ? confirm(f) : list(f))}>
                <Icon name={file ? 'file' : 'folder'} />
                <span className="ell">{base}</span>
              </button>
            );
          })}
      </div>
      {!dirOnly && (
        <label className="row path-field">
          {messages.filename}
          <input
            id="localName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') choose();
            }}
          />
        </label>
      )}
      <div className="row bottom">
        <span>{messages.localFileSystem}</span>
        <div className="grow" />
        <button onClick={close}>{messages.cancel}</button>
        <button
          className="primary"
          id="acceptPath"
          onClick={choose}
          disabled={!folder.trim() || (!dirOnly && !name.trim())}
        >
          {dirOnly ? messages.chooseFolder : picker.kind === 'loadWorkspace' ? messages.open : messages.save}
        </button>
      </div>
    </dialog>
  );
}
