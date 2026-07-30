import { useStore } from "../../stores/useStore";

const nodes = [
  "QC-1", "QC-2", "QC-3",
  "M-0", "M-1", "M-2", "M-3", "M-4", "M-5", "M-6", "M-7", "M-8", "M-9",
  "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry",
  "S-0", "S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8", "S-9",
  "Gate", "Warehouse", "Charge-1", "Charge-2", "Charge-3",
];

export default function SearchControls() {
  const {
    showSearchProcess, setShowSearchProcess,
    searchSpeed, setSearchSpeed,
    showDijkstraComparison, setShowDijkstraComparison,
    searchPath, nodesExpanded, planningTimeMs,
    comparisonResult,
    setSearchPath, setSearchSteps, setNodesExpanded, setPlanningTimeMs,
    setComparisonResult,
    setDijkstraPath, setDijkstraSteps,
    startNode, setStartNode,
    endNode, setEndNode,
  } = useStore();

  const runSearch = async () => {
    try {
      const resp = await fetch(`/api/path/astar?start=${startNode}&goal=${endNode}`);
      const data = await resp.json();
      setSearchPath(data.path || []);
      setSearchSteps(data.steps || []);
      setNodesExpanded(data.nodes_expanded || 0);
      setPlanningTimeMs(data.planning_time_ms || 0);

      if (showDijkstraComparison) {
        const resp2 = await fetch(`/api/path/dijkstra?start=${startNode}&goal=${endNode}`);
        const data2 = await resp2.json();
        setComparisonResult({
          path: data2.path || [],
          cost: data2.cost,
          nodes_expanded: data2.nodes_expanded,
        });
        setDijkstraPath(data2.path || []);
        setDijkstraSteps(data2.steps || []);
      }
    } catch {
      console.error("Search failed");
    }
  };

  return (
    <div className="absolute top-3 left-3 bg-white/95 border border-neutral-200 rounded-lg shadow-sm p-3 z-10 w-[280px]" onClick={(e) => e.stopPropagation()}>
      <div className="text-[10px] font-mono text-neutral-400 mb-2">A* PATHFINDING</div>

      <div className="grid grid-cols-2 gap-2 mb-3">
        <div>
          <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">START</label>
          <select
            value={startNode}
            onChange={(e) => setStartNode(e.target.value)}
            className="w-full text-[11px] font-mono bg-neutral-50 border border-neutral-200 rounded px-2 py-1 focus:outline-none"
          >
            {nodes.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <div>
          <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">GOAL</label>
          <select
            value={endNode}
            onChange={(e) => setEndNode(e.target.value)}
            className="w-full text-[11px] font-mono bg-neutral-50 border border-neutral-200 rounded px-2 py-1 focus:outline-none"
          >
            {nodes.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      </div>

      <button
        onClick={runSearch}
        className="w-full bg-black text-white text-xs font-mono py-1.5 rounded hover:bg-neutral-800 transition-colors mb-3"
      >
        Run A*
      </button>

      {searchPath.length > 1 && (
        <div className="grid grid-cols-3 gap-1 mb-3">
          <div className="bg-neutral-50 rounded px-2 py-1 text-center">
            <div className="text-[9px] font-mono text-neutral-400">COST</div>
            <div className="text-xs font-mono font-semibold text-neutral-900">{searchPath.length - 1}</div>
          </div>
          <div className="bg-neutral-50 rounded px-2 py-1 text-center">
            <div className="text-[9px] font-mono text-neutral-400">NODES</div>
            <div className="text-xs font-mono font-semibold text-neutral-900">{nodesExpanded}</div>
          </div>
          <div className="bg-neutral-50 rounded px-2 py-1 text-center">
            <div className="text-[9px] font-mono text-neutral-400">TIME</div>
            <div className="text-xs font-mono font-semibold text-neutral-900">{planningTimeMs.toFixed(1)}ms</div>
          </div>
        </div>
      )}

      {showDijkstraComparison && comparisonResult && (
        <div className="mb-3 p-2 bg-neutral-50 rounded border border-neutral-200">
          <div className="text-[9px] font-mono text-neutral-400 mb-1">DIJKSTRA COMPARISON</div>
          <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
            <div>Cost: <span className="font-semibold">{comparisonResult.cost.toFixed(1)}</span></div>
            <div>Nodes: <span className="font-semibold">{comparisonResult.nodes_expanded}</span></div>
          </div>
          {nodesExpanded > 0 && comparisonResult.nodes_expanded > 0 && (
            <div className="text-[9px] font-mono text-amber-600 mt-1">
              Dijkstra explored {((comparisonResult.nodes_expanded - nodesExpanded) / nodesExpanded * 100).toFixed(0)}% more nodes
            </div>
          )}
        </div>
      )}

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-[11px] text-neutral-600 cursor-pointer">
          <input
            type="checkbox"
            checked={showSearchProcess}
            onChange={(e) => setShowSearchProcess(e.target.checked)}
            className="w-3.5 h-3.5 rounded border-neutral-300"
          />
          Show search process
        </label>

        {showSearchProcess && (
          <div>
            <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">
              SPEED: {searchSpeed.toFixed(1)}x
            </label>
            <input
              type="range"
              min={0.25}
              max={5}
              step={0.25}
              value={searchSpeed}
              onChange={(e) => setSearchSpeed(parseFloat(e.target.value))}
              className="w-full h-1 accent-black"
            />
          </div>
        )}

        <label className="flex items-center gap-2 text-[11px] text-neutral-600 cursor-pointer">
          <input
            type="checkbox"
            checked={showDijkstraComparison}
            onChange={(e) => {
              setShowDijkstraComparison(e.target.checked);
              if (e.target.checked) runSearch();
            }}
            className="w-3.5 h-3.5 rounded border-neutral-300"
          />
          Compare with Dijkstra
        </label>
      </div>
    </div>
  );
}
