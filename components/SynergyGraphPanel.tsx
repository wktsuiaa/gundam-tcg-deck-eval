'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type NodeMouseHandler,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { RotateCcw, Search } from 'lucide-react';
import type {
  DeckSynergyGraph,
  GundamCardPrint,
  SavedDeck,
  SynergyEdgeLayer,
} from '@/types/gundam';
import { buildDeckSynergyGraph } from '@/lib/deck-engine';
import { SynergyGraphNodeMemo, type FlowCardNode, type FlowCardNodeData } from '@/components/SynergyGraphNode';
import { SYNERGY_LAYER_META, SynergyGraphSidebar } from '@/components/SynergyGraphSidebar';

interface SynergyGraphPanelProps {
  deck: SavedDeck;
  byPrintId: Map<string, GundamCardPrint>;
  byCardNo: Map<string, GundamCardPrint>;
  onAdjustQty: (card: GundamCardPrint, delta: number) => void;
  onInspectCard: (cardNo: string, printId?: string) => void;
  onJumpToSearch: (query: string) => void;
}

const NODE_TYPES: NodeTypes = {
  synergyCard: SynergyGraphNodeMemo,
};

export function SynergyGraphPanel({
  deck,
  byPrintId,
  byCardNo,
  onAdjustQty,
  onInspectCard,
  onJumpToSearch,
}: SynergyGraphPanelProps) {
  const graph: DeckSynergyGraph = useMemo(
    () => buildDeckSynergyGraph(deck, byPrintId, byCardNo),
    [deck, byPrintId, byCardNo]
  );

  const [enabledLayers, setEnabledLayers] = useState<Record<SynergyEdgeLayer, boolean>>({
    LINK_PAIR: true,
    TRAIT_SYNERGY: true,
    DEFENSE_BASE: true,
    REMOVAL_TRIGGER: true,
    RESOURCE_ENGINE: true,
    PASSIVE_TRAIT: false,
  });
  const [selectedCardNo, setSelectedCardNo] = useState<string | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const lastLayoutVersionRef = useRef(0);

  const activeEdgesRaw = useMemo(() => {
    const base = graph.edges.filter((e) => enabledLayers[e.layer]);
    if (enabledLayers.PASSIVE_TRAIT) {
      return [...base, ...graph.passiveTraitEdges];
    }
    return base;
  }, [graph.edges, graph.passiveTraitEdges, enabledLayers]);

  const connectedNeighbors = useMemo(() => {
    if (!selectedCardNo) return null;
    const set = new Set<string>([selectedCardNo]);
    for (const e of activeEdgesRaw) {
      if (e.source === selectedCardNo) set.add(e.target);
      if (e.target === selectedCardNo) set.add(e.source);
    }
    return set;
  }, [selectedCardNo, activeEdgesRaw]);

  const computedNodes: FlowCardNode[] = useMemo(
    () =>
      graph.nodes.map((gn) => ({
        id: gn.id,
        type: 'synergyCard',
        position: gn.position,
        data: {
          graphNode: gn,
          focused: selectedCardNo === gn.id,
          dimmed: Boolean(connectedNeighbors && !connectedNeighbors.has(gn.id)),
        },
      })),
    [graph.nodes, selectedCardNo, connectedNeighbors]
  );

  const computedEdges: Edge[] = useMemo(
    () =>
      activeEdgesRaw.map((e) => {
        const meta = SYNERGY_LAYER_META[e.layer];
        const touchesSelected =
          !selectedCardNo || e.source === selectedCardNo || e.target === selectedCardNo;
        const opacity = touchesSelected ? (e.layer === 'PASSIVE_TRAIT' ? 0.55 : 0.92) : 0.1;
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          label: touchesSelected && selectedCardNo ? e.label : undefined,
          markerEnd:
            e.layer === 'PASSIVE_TRAIT' || e.layer === 'DEFENSE_BASE'
              ? undefined
              : { type: MarkerType.ArrowClosed, color: meta.color, width: 14, height: 14 },
          style: {
            stroke: meta.color,
            strokeWidth: touchesSelected && selectedCardNo ? 2.4 : e.layer === 'LINK_PAIR' ? 2.1 : 1.5,
            strokeDasharray: meta.strokeDasharray,
            opacity,
          },
          labelStyle: {
            fill: '#E2E8F0',
            fontSize: 10,
            fontFamily: 'var(--font-mono)',
          },
          labelBgStyle: {
            fill: '#0B0E14',
            fillOpacity: 0.9,
          },
        };
      }),
    [activeEdgesRaw, selectedCardNo]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<FlowCardNode>(computedNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(computedEdges);

  useEffect(() => {
    const resetRequested = lastLayoutVersionRef.current !== layoutVersion;
    lastLayoutVersionRef.current = layoutVersion;
    setNodes((prev) => {
      const posById = new Map(prev.map((n) => [n.id, n.position]));
      return computedNodes.map((n) => ({
        ...n,
        position: resetRequested ? n.position : posById.get(n.id) ?? n.position,
      }));
    });
  }, [computedNodes, layoutVersion, setNodes]);

  useEffect(() => {
    setEdges(computedEdges);
  }, [computedEdges, setEdges]);

  const toggleLayer = (layer: SynergyEdgeLayer) => {
    setEnabledLayers((prev) => ({ ...prev, [layer]: !prev[layer] }));
  };

  const handleNodeClick: NodeMouseHandler<FlowCardNode> = useCallback((_, node) => {
    setSelectedCardNo((prev) => (prev === node.id ? null : node.id));
  }, []);

  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedCardNo) ?? null,
    [graph.nodes, selectedCardNo]
  );

  const selectedNodeEdges = useMemo(() => {
    if (!selectedCardNo) return [];
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
    return activeEdgesRaw
      .filter((e) => e.source === selectedCardNo || e.target === selectedCardNo)
      .map((e) => {
        const partnerId = e.source === selectedCardNo ? e.target : e.source;
        return {
          edge: e,
          partner: nodeById.get(partnerId),
          direction: (e.source === selectedCardNo ? 'outgoing' : 'incoming') as 'outgoing' | 'incoming',
        };
      });
  }, [selectedCardNo, activeEdgesRaw, graph.nodes]);

  const layerCounts = useMemo(() => {
    const counts: Record<SynergyEdgeLayer, number> = {
      LINK_PAIR: 0,
      TRAIT_SYNERGY: 0,
      DEFENSE_BASE: 0,
      REMOVAL_TRIGGER: 0,
      RESOURCE_ENGINE: 0,
      PASSIVE_TRAIT: graph.passiveTraitEdges.length,
    };
    for (const e of graph.edges) counts[e.layer] += 1;
    return counts;
  }, [graph.edges, graph.passiveTraitEdges.length]);

  if (graph.nodes.length === 0) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#131822] p-12 text-center space-y-3">
        <h3 className="font-display text-xl font-bold text-white">Empty Main Deck</h3>
        <p className="mx-auto max-w-md text-xs text-slate-400">
          Add Units, Pilots, Commands, or Bases to visualize Link pairings, Trait targets, mechanical synergies, and structural deck flaws.
        </p>
        <button
          type="button"
          onClick={() => onJumpToSearch('')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
        >
          <Search className="h-3.5 w-3.5" />
          <span>Browse Card Catalog</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#131822] p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(Object.keys(SYNERGY_LAYER_META) as SynergyEdgeLayer[]).map((layer) => {
            const meta = SYNERGY_LAYER_META[layer];
            const active = enabledLayers[layer];
            return (
              <button
                key={layer}
                type="button"
                onClick={() => toggleLayer(layer)}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-white/25 bg-white/[0.08] text-white'
                    : 'border-white/[0.06] bg-[#0B0E14] text-slate-400 hover:text-slate-200'
                }`}
              >
                <span
                  className="h-1.5 w-3 shrink-0 rounded-xs"
                  style={{ backgroundColor: active ? meta.color : '#475569' }}
                />
                <span>{meta.label}</span>
                <span className="font-mono text-[10px] tabular-nums text-slate-400">
                  {layerCounts[layer]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-300">
          <span>{graph.summary.nodeCount} cards</span>
          <span className="text-slate-600">·</span>
          <span>{activeEdgesRaw.length} edges</span>
          <span className="text-slate-600">·</span>
          <span className={graph.summary.errorCount > 0 ? 'text-red-400' : 'text-slate-400'}>
            {graph.summary.errorCount} errors
          </span>
          <span className="text-slate-600">·</span>
          <span className={graph.summary.warningCount > 0 ? 'text-amber-300' : 'text-slate-400'}>
            {graph.summary.warningCount} warnings
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedCardNo(null);
              setLayoutVersion((v) => v + 1);
            }}
            className="flex items-center gap-1 rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 font-sans text-xs text-slate-200 hover:bg-white/10 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset Layout</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-8 flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0B0E14]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#131822] px-4 py-2 text-[11px] text-slate-300">
            <span className="font-medium">
              Synergy Pods · Pilots &amp; Enablers → Linked Units &amp; Payoffs (Standalone below)
            </span>
            <span className="font-mono tabular-nums text-slate-400">
              {graph.summary.podCount} pod{graph.summary.podCount === 1 ? '' : 's'} ·{' '}
              {graph.summary.standaloneCount} standalone
            </span>
          </div>
          <div className="h-[600px] w-full">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodeClick={handleNodeClick}
              onPaneClick={() => setSelectedCardNo(null)}
              fitView
              fitViewOptions={{ padding: 0.16 }}
              minZoom={0.35}
              maxZoom={1.6}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="#1E293B" gap={24} size={1} />
              <Controls className="!border-white/10 !bg-[#131822] !text-slate-200 [&>button]:!border-white/10 [&>button]:!bg-[#131822] [&>button]:!fill-slate-200" />
              <MiniMap
                pannable
                zoomable
                nodeColor={(n) => {
                  const flaws = (n.data as FlowCardNodeData | undefined)?.graphNode?.flaws ?? [];
                  if (flaws.some((f) => f.severity === 'error')) return '#EF4444';
                  if (flaws.some((f) => f.severity === 'warning')) return '#F59E0B';
                  return '#3B82F6';
                }}
                maskColor="rgba(11, 14, 20, 0.75)"
                className="!border !border-white/10 !bg-[#131822]"
              />
            </ReactFlow>
          </div>
        </div>

        <SynergyGraphSidebar
          selectedNode={selectedNode}
          selectedNodeEdges={selectedNodeEdges}
          flaws={graph.flaws}
          selectedCardNo={selectedCardNo}
          onSelectCardNo={setSelectedCardNo}
          onAdjustQty={onAdjustQty}
          onInspectCard={onInspectCard}
          onJumpToSearch={onJumpToSearch}
        />
      </div>
    </div>
  );
}
