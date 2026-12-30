import messages from './en.json' with { type: 'json' };
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { desktop, isMac } from './transport';
import { Icon } from './Icon';
import type { WorkspaceProps } from './view';

export const GraphTabs = memo(function GraphTabs({ tabs }: Pick<WorkspaceProps, 'tabs'>) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current
      ?.querySelector('[aria-selected=true]')
      ?.closest('.graph-tab')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tabs]);
  return (
    <div id="graphTabs" ref={list} role="tablist" aria-label={messages.graphTabs}>
      {tabs.map((page, i) => (
        <div
          key={i}
          className="graph-tab"
          onAuxClick={(e) => {
            if (e.button === 1) page.close();
          }}
        >
          <button
            className="graph-link"
            role="tab"
            aria-selected={page.active}
            title={page.title}
            onClick={page.select}
          >
            <Icon name={page.symbol} />
            <span className="ell">{page.label}</span>
          </button>
          {tabs.length > 1 && (
            <button className="icon remove-graph" title={messages.closeGraph} onClick={page.close}>
              <Icon name="x" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
});

export const Explorer = memo(function Explorer({ outline }: Pick<WorkspaceProps, 'outline'>) {
  const list = useRef<HTMLDivElement>(null);
  const result = outline.count !== undefined;
  useLayoutEffect(() => {
    if (outline.reveal) list.current?.querySelector('.selected')?.scrollIntoView({ block: 'center' });
  }, [outline]);
  return (
    <div ref={list} id="exploreList">
      {result && (
        <div className="empty">
          {messages.matches} ({outline.count})
        </div>
      )}
      {outline.rows.map((row) => (
        <button
          key={row.id}
          className={[
            'item',
            result && 'result',
            row.group && 'group',
            row.selected && 'selected',
            row.muted && 'muted',
          ]
            .filter(Boolean)
            .join(' ')}
          data-id={row.id}
          style={{ paddingLeft: 8 + row.indent * 13 }}
          title={row.title}
          onClick={(e) =>
            row.select(!!(e.target as Element).closest('.twist'), isMac ? e.metaKey : e.ctrlKey)
          }
          onDoubleClick={row.inspect}
        >
          {!result && (
            <span className="twist">
              {row.count > 0 && <Icon name={row.open ? 'chevron-down' : 'chevron-right'} />}
            </span>
          )}
          <Icon name={row.symbol} color={row.color} />
          {result ? (
            <div>
              <div className="ell">{row.name}</div>
              <small className="ell">{row.details}</small>
            </div>
          ) : (
            <span className="ell">{row.name}</span>
          )}
          {row.group && <span className="count">{row.count}</span>}
        </button>
      ))}
      {outline.more && (
        <button className="item" onClick={outline.more}>
          {messages.more}
        </button>
      )}
    </div>
  );
});

export const Diagnostics = memo(function Diagnostics({
  data,
  failure,
  jump,
}: Pick<WorkspaceProps, 'data' | 'failure' | 'jump'>) {
  const files = useMemo(
    () =>
      new Set(
        data?.nodes
          .filter((n) => ['script', 'go', 'file', 'scene', 'prefab', 'asset'].includes(n.kind))
          .map((n) => n.file),
      ),
    [data],
  );
  if (!data) return null;
  return (
    <>
      <div className="dock-heading">
        {messages.diagnostics + ' '}
        {data.issues.length}
      </div>
      {failure && <p>{failure}</p>}
      <p>
        {messages.unresolved} ({data.stats.unresolved}). {messages.unresolvedHint}
      </p>
      {data.issues.map((d, i) => (
        <button
          key={i}
          className="usage"
          disabled={!files.has(d.file)}
          title={d.message}
          onClick={() => jump(d)}
        >
          <div className="ell">{d.message}</div>
          <div className="small ell">
            {d.file} &middot; L{d.line}
          </div>
        </button>
      ))}
    </>
  );
});

export const Report = memo(function Report({ data, run }: Pick<WorkspaceProps, 'data' | 'run'>) {
  if (!data) return null;
  const metrics = {
    [messages.node]: data.nodes.length,
    [messages.graphEdges]: data.edges.length,
    [messages.filePairs]: data.reportSummary?.directedFilePairs,
    [messages.candidateEdges]: data.reportSummary?.candidateEdges,
  };
  return (
    <>
      <div className="dock-heading">{messages.reportHeading}</div>
      <div className="report-metrics">
        {Object.entries(metrics).map(([label, value]) => (
          <div key={label}>
            <b>{value ?? '-'}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <p>
        {data.reportPath
          ? messages.autoSaved
          : messages.autoSaveFailure + ' ' + (data.reportError || messages.noReport)}
      </p>
      <div className="report-path">{data.reportPath}</div>
      <p>{messages.reportContents}</p>
      <p>{messages.reportOverwrite}</p>
      <div className="row report-actions">
        {(desktop ? data.reportPath : data.hasReport) && (
          <button id="showReport" onClick={() => run('showReport', data.revision)}>
            {desktop ? messages.revealReport : messages.downloadReport}
          </button>
        )}
        {data.hasReport && (
          <button id="exportReport" onClick={() => run('exportReport', data.revision)}>
            {messages.saveAs}
          </button>
        )}
      </div>
    </>
  );
});
