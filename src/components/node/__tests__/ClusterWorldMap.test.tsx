import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ClusterWorldMap, buildWorldMapMarkers } from "../ClusterWorldMap";
import type { HomeNodeSummary } from "@/services/wsStore";

function makeNode(overrides: Partial<HomeNodeSummary>): HomeNodeSummary {
  return {
    uuid: "node-1",
    group: "prod",
    region: "JP",
    hidden: false,
    weight: 0,
    online: true,
    cpuPct: 10,
    ramUsed: 1024,
    ramTotal: 4096,
    swapUsed: 0,
    swapTotal: 0,
    diskUsed: 2048,
    diskTotal: 8192,
    connectionsTcp: 10,
    connectionsUdp: 5,
    process: 0,
    load1: 0,
    load5: 0,
    load15: 0,
    netUp: 1024,
    netDown: 2048,
    trafficUp: 0,
    trafficDown: 0,
    uptime: 3600,
    ...overrides,
  };
}

describe("ClusterWorldMap", () => {
  it("groups nodes by resolved city and separates cities in the same country", () => {
    const nodes: HomeNodeSummary[] = [
      makeNode({ uuid: "us-la-1", region: "US", online: true }),
      makeNode({ uuid: "us-ny-1", region: "US", online: true }),
      makeNode({ uuid: "jp-tyo-1", region: "JP", online: true }),
      makeNode({ uuid: "jp-tyo-2", region: "JP", online: false }),
    ];
    const names = new Map<string, string>([
      ["us-la-1", "Los Angeles CN2"],
      ["us-ny-1", "New York Worker"],
      ["jp-tyo-1", "Tokyo Edge 01"],
      ["jp-tyo-2", "Tokyo Edge 02"],
    ]);

    const { markers, regionCount } = buildWorldMapMarkers(nodes, names);
    expect(regionCount).toBe(2);
    expect(markers).toHaveLength(3);

    const tokyo = markers.find((m) => m.city === "东京");
    expect(tokyo).toBeDefined();
    expect(tokyo?.onlineCount).toBe(1);
    expect(tokyo?.offlineCount).toBe(1);
    expect(tokyo?.status).toBe("partial");
  });

  it("renders SVG world map with palette data attribute and city beacons", () => {
    const nodes: HomeNodeSummary[] = [
      makeNode({ uuid: "sg-1", region: "SG", online: true }),
      makeNode({ uuid: "de-1", region: "DE", online: false }),
    ];
    const names = new Map<string, string>([
      ["sg-1", "Singapore API"],
      ["de-1", "Frankfurt DB"],
    ]);

    const dottedHtml = renderToStaticMarkup(
      <ClusterWorldMap
        nodes={nodes}
        nameByUuid={names}
        onlinePct={50}
        onlineNodes={1}
        offlineNodes={1}
        totalNodes={2}
        colorTheme="divergence"
      />,
    );

    expect(dottedHtml).toContain('data-palette="divergence"');
    expect(dottedHtml).toContain('data-map-style="dotted"');
    expect(dottedHtml).toContain('data-map-tint="false"');
    expect(dottedHtml).toContain("mao-worldmap-dots");
    expect(dottedHtml).toContain("mao-map-beacon is-online");
    expect(dottedHtml).toContain("mao-map-beacon is-offline");
    expect(dottedHtml).toContain("覆盖地区");

    const outlineHtml = renderToStaticMarkup(
      <ClusterWorldMap
        nodes={nodes}
        nameByUuid={names}
        onlinePct={50}
        onlineNodes={1}
        offlineNodes={1}
        totalNodes={2}
        colorTheme="aurora"
        mapStyle="outline"
        enableTint={true}
      />,
    );
    expect(outlineHtml).toContain('data-map-style="outline"');
    expect(outlineHtml).toContain('data-map-tint="true"');
    expect(outlineHtml).toContain("mao-worldmap-land");
  });
});
