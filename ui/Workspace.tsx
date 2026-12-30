import messages from './en.json' with { type: 'json' };
import { Icon } from './Icon';
import { modifier } from './transport';
import { Diagnostics, Report, GraphTabs, Explorer } from './Panels';
import type { WorkspaceProps } from './view';

export function Workspace({ tabs, outline, data, failure, run, jump }: WorkspaceProps) {
  return (
    <main>
      <aside id="explorer">
        <div className="row title">
          <Icon name="panels-top-left" />
          {messages.projectResources}
          <div className="grow"></div>
          <button id="collapse" title={messages.collapseAll} className="icon">
            <Icon name="list-collapse" />
          </button>
        </div>
        <div className="search">
          <Icon name="search" />
          <input id="query" placeholder={messages.searchPlaceholder} spellCheck="false" />
          <kbd>{modifier} K</kbd>
          <button id="clear" className="icon" hidden>
            <Icon name="x" />
          </button>
        </div>
        <label className="languageFilter">
          <Icon name="code" />
          <select id="language" aria-label={messages.filterLanguage}>
            <option value="">{messages.allLanguages}</option>
          </select>
        </label>
        <div className="row" id="layout">
          <button id="folders" className="active">
            {messages.folders}
          </button>
          <button id="groups">{messages.categories}</button>
          <button className="icon" id="goRoot" title={messages.goRoot}>
            <Icon name="house" />
          </button>
        </div>
        <Explorer outline={outline} />
      </aside>
      <div className="split" id="leftSplit" data-pane="left"></div>
      <section id="workspace">
        <nav id="documents" aria-label={messages.documents}>
          <button
            id="toggleExplorer"
            className="icon"
            title={messages.toggleExplorer + '  ' + modifier + ' + B'}
            aria-expanded="true"
          >
            <Icon name="panel-left" />
          </button>
          <button id="overview" title={messages.toggleOverview} aria-pressed="false">
            <Icon name="network" />
            <span>{messages.overview}</span>
          </button>
          <GraphTabs tabs={tabs} />
          <button id="newGraph" className="icon" title={messages.duplicateGraph + '  ' + modifier + ' + T'}>
            <Icon name="plus" />
          </button>
        </nav>
        <div id="bar" className="row">
          <button id="back" className="icon" title={messages.back}>
            <Icon name="arrow-left" />
          </button>
          <button id="forward" className="icon" title={messages.forward}>
            <Icon name="arrow-right" />
          </button>
          <div className="divider"></div>
          <div id="atlasTabs" hidden>
            <button id="dependencies">{messages.fileDependencies}</button>
            <button id="methodGraph">{messages.crossFileCalls}</button>
            <button id="hierarchy">{messages.hierarchy}</button>
          </div>
          <button className="icon" id="atlasUp" hidden title={messages.goUp}>
            <Icon name="corner-left-up" />
          </button>
          <button className="icon" id="atlasHome" hidden title={messages.overviewHome}>
            <Icon name="house" />
          </button>
          <div id="modes">
            <button data-mode="flow">{messages.flow}</button>
            <button data-mode="structure">{messages.structure}</button>
            <button data-mode="all">{messages.all}</button>
          </div>
          <div className="grow"></div>
          <button className="icon" id="fileFrames" aria-pressed="true" title={messages.frameByFile}>
            <Icon name="group" />
          </button>
          <button className="icon" id="palette" title={messages.palette}>
            <Icon name="palette" />
          </button>
          <select id="direction" aria-label={messages.direction}>
            <option value="0">{messages.both}</option>
            <option value="-1">{messages.incoming}</option>
            <option value="1">{messages.outgoing}</option>
          </select>
          <div className="steps">
            <button id="less" className="icon" title={messages.decreaseDepth}>
              <Icon name="minus" />
            </button>
            <span id="depth">{messages.oneLevel}</span>
            <button id="more" className="icon" title={messages.increaseDepth}>
              <Icon name="plus" />
            </button>
          </div>
          <button className="icon" id="toggle" title={messages.toggleDock}>
            <Icon name="panel-right" />
          </button>
        </div>
        <div id="viewport" tabIndex={0}>
          <div id="world">
            <div id="frames"></div>
            <svg id="wires"></svg>
            <div id="cards"></div>
          </div>
          <div id="crumb">
            <Icon name="git-fork" />
            <span id="breadcrumb"></span>
          </div>
          <div id="legend">
            <span>{messages.directEdges}</span>
            <span>{messages.candidateEdges}</span>
            <span>{messages.backEdges}</span>
          </div>
          <div id="zoom" className="row">
            <button className="icon" id="out" title={messages.zoomOut}>
              <Icon name="minus" />
            </button>
            <button id="percent" title={messages.resetZoom}>
              100%
            </button>
            <button className="icon" id="in" title={messages.zoomIn}>
              <Icon name="plus" />
            </button>
            <div className="divider"></div>
            <button id="fit" className="icon" title={messages.fit}>
              <Icon name="scan" />
            </button>
          </div>
          <canvas
            id="minimap"
            width="340"
            height="202"
            hidden
            aria-label={messages.minimap}
            title={messages.panHint}
          ></canvas>
          <div id="budget" hidden></div>
        </div>
        <div id="hint">
          <Icon name="mouse-pointer-2" />
          <span>{messages.canvasHint}</span>
        </div>
      </section>
      <div className="split" id="rightSplit" data-pane="right"></div>
      <aside id="inspector">
        <div id="dockTabs" role="tablist" aria-label={messages.tools}>
          <button id="inspectTab" data-dock="codeDock" role="tab" aria-selected="true">
            <Icon name="code-xml" />
            {messages.inspector}
          </button>
          <button id="issuesTab" data-dock="issueDock" role="tab" aria-selected="false">
            <Icon name="activity" />
            {messages.diagnostics}
          </button>
          <button id="reportTab" data-dock="reportDock" role="tab" aria-selected="false">
            <Icon name="file-json" />
            {messages.report}
          </button>
          <div className="grow"></div>
          <button className="icon" id="closePanel" title={messages.closeDock}>
            <Icon name="x" />
          </button>
        </div>
        <section id="codeDock" role="tabpanel" aria-labelledby="inspectTab">
          <div className="row" id="symbolRow">
            <div>
              <div id="symbolTitle"></div>
              <div id="symbolInfo"></div>
            </div>
            <button id="reroot" title={messages.centerNode}>
              <Icon name="focus" />
              {messages.focus}
            </button>
          </div>
          <div id="tabs" className="row">
            <button id="codeTab" className="active">
              {messages.source}
            </button>
            <button id="usageTab">
              {messages.references + ' '}
              <span id="usageCount"></span>
            </button>
            <div className="grow"></div>
            <select id="scope" title={messages.highlightScope}>
              <option value="node">{messages.thisNode}</option>
              <option value="tree">{messages.expandedTree}</option>
            </select>
          </div>
          <div id="sourceNav" className="row">
            <select id="files" aria-label={messages.file}></select>
            <div className="grow"></div>
            <button className="icon" id="wrap" title={messages.wrap} aria-pressed="true">
              <Icon name="wrap-text" />
            </button>
            <span id="hit"></span>
            <button className="icon" id="prev" title={messages.previous}>
              <Icon name="chevron-up" />
            </button>
            <button className="icon" id="next" title={messages.next}>
              <Icon name="chevron-down" />
            </button>
          </div>
          <div
            id="source"
            className="wrapped"
            tabIndex={0}
            role="region"
            aria-label={messages.readOnlySource}
          ></div>
          <div id="usages" hidden></div>
          <div id="filePath"></div>
        </section>
        <section id="issueDock" role="tabpanel" aria-labelledby="issuesTab" hidden>
          <Diagnostics data={data} failure={failure} jump={jump} />
        </section>
        <section id="reportDock" role="tabpanel" aria-labelledby="reportTab" hidden>
          <Report data={data} run={run} />
        </section>
      </aside>
    </main>
  );
}
