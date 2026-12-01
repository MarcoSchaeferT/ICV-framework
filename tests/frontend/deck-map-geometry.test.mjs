import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import {
  buildCountryRecords,
  buildGridCellBuffers,
  buildGridVertexColors,
  computeLeafletCamera,
  findCountryByName,
  hitTestCountries,
  isWebGL2Available,
  normalizeLongitude,
  parseColorToRGBA,
  resolveGridQuad,
  resolvePolygonStyles,
  valueToLutIndex,
} from '../../src/components/plots/maps/deck/mapGeometry.ts';
import {
  buildPackedGeometry,
  combineGeometryAndValues,
  computeGridCellKey,
  computeGridCellKeyFromTopLeft,
  parseBinaryGridFrame,
} from '../../src/components/plots/maps/deck/binaryGridCodec.ts';
import {
  clearAllBoundedCaches,
  clearAllBoundedCachesForUrl,
  createBoundedInflightCache,
} from '../../src/app/hooks/boundedInflightCache.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith('./') &&
      !specifier.endsWith('.ts') &&
      context.parentURL?.endsWith('.ts')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { Canvas2DGridRenderer } = await import(
  '../../src/components/plots/maps/deck/Canvas2DGridRenderer.ts'
);

function encodeBinaryGridTestFrame(meta, buffers) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(meta));
  const paddingLen = (8 - ((12 + jsonBytes.length) % 8)) % 8;
  const headerLen = jsonBytes.length + paddingLen;
  const dataLen = buffers.reduce((sum, b) => sum + b.byteLength, 0);
  const out = new Uint8Array(12 + headerLen + dataLen);
  out.set(new TextEncoder().encode('ICVGRID2'), 0);
  new DataView(out.buffer).setUint32(8, headerLen, true);
  out.set(jsonBytes, 12);
  out.fill(0x20, 12 + jsonBytes.length, 12 + headerLen);
  let offset = 12 + headerLen;
  for (const buf of buffers) {
    out.set(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), offset);
    offset += buf.byteLength;
  }
  return out.buffer;
}

test('buildGridCellBuffers packs [lng, lat] quads and skips missing or non-finite values', () => {
  const grid = new Map([
    [1, { topLeft: [52, 13], feature: 0.25 }],
    [2, { bounds: [10, 9, 20, 21], feature: 0.75 }],
    [3, { topLeft: [50, 10], feature: null }],
    [4, { topLeft: [50, 10], feature: undefined }],
    [5, { topLeft: [50, 10], feature: '' }],
    [6, { topLeft: [50, 10], feature: true }],
    [7, { topLeft: [50, 10], feature: Number.NaN }],
  ]);

  const buffers = buildGridCellBuffers(grid, { lat: 0.5, lng: 1 });
  assert.equal(buffers.cellCount, 2);
  assert.equal(buffers.minValue, 0.25);
  assert.equal(buffers.maxValue, 0.75);
  assert.deepEqual(Array.from(buffers.startIndices), [0, 4, 8]);
  assert.deepEqual(Array.from(buffers.indices), [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  // First cell: north=52, south=51.5, west=13, east=14 in [lng, lat] order
  assert.deepEqual(Array.from(buffers.positions.slice(0, 8)), [
    13, 52,
    14, 52,
    14, 51.5,
    13, 51.5,
  ]);
  // Second cell from bounds [north=10, south=9, west=20, east=21]
  assert.deepEqual(Array.from(buffers.positions.slice(8, 16)), [
    20, 10,
    21, 10,
    21, 9,
    20, 9,
  ]);
});

test('resolveGridQuad honors precedence: topLeft > bounds > corners > geometry', () => {
  assert.deepEqual(
    resolveGridQuad(
      {
        topLeft: [2, 1],
        bounds: [9, 8, 7, 6],
        feature: 1,
      },
      { lat: 1, lng: 2 },
    ),
    [[2, 1], [2, 3], [1, 3], [1, 1]],
  );

  assert.deepEqual(
    resolveGridQuad(
      {
        corners: [10, 20, 10, 21, 9, 21, 9, 20],
        feature: 1,
      },
      { lat: 0, lng: 0 },
    ),
    [[10, 20], [10, 21], [9, 21], [9, 20]],
  );
});

test('buildGridVertexColors maps scalar values to per-vertex RGBA bytes via LUT', () => {
  const values = new Float32Array([0, 1]);
  const colors = buildGridVertexColors(values, 0, 1, (v) =>
    v <= 0.5 ? 'rgb(10, 20, 30)' : 'rgba(200, 100, 50, 0.5)',
  );

  assert.equal(colors.length, 2 * 4 * 4);
  // All 4 vertices of cell 0 share rgb(10, 20, 30, 255)
  assert.deepEqual(Array.from(colors.slice(0, 4)), [10, 20, 30, 255]);
  assert.deepEqual(Array.from(colors.slice(12, 16)), [10, 20, 30, 255]);
  // All 4 vertices of cell 1 share rgba(200, 100, 50, 128)
  assert.deepEqual(Array.from(colors.slice(16, 20)), [200, 100, 50, 128]);
});

test('country hit testing handles outer rings, holes, longitude wrapping, and localized names', () => {
  const featureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: 'Testland', NAME_de: 'Testland-DE', iso_a3: 'TST' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            // Outer square: lng [0, 10], lat [0, 10]
            [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
            // Interior hole: lng [4, 6], lat [4, 6]
            [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
          ],
        },
      },
    ],
  };

  const countries = buildCountryRecords(featureCollection);
  assert.equal(countries.length, 1);

  // Inside outer ring, outside hole -> hit
  assert.equal(hitTestCountries(countries, 2, 2)?.code, 'TST');
  // Wrapped longitude (+360°) -> still hits
  assert.equal(hitTestCountries(countries, 2, 362)?.code, 'TST');
  // Inside interior hole -> miss
  assert.equal(hitTestCountries(countries, 5, 5), null);
  // Outside polygon -> miss
  assert.equal(hitTestCountries(countries, 20, 20), null);

  assert.equal(findCountryByName(countries, 'tst')?.id, 1);
  assert.equal(findCountryByName(countries, 'Testland-DE')?.id, 1);
  assert.equal(findCountryByName(countries, 'Unknown'), undefined);
});

test('computeLeafletCamera aligns EPSG:4326 OrthographicView and EPSG:3857 MapView scales', () => {
  // Mock EPSG:4326 Leaflet map at zoom 2: 256 * 2^2 / 180 = 5.6888... px/deg
  const scale4326 = (256 * Math.pow(2, 2)) / 180;
  const mockOrthoMap = {
    getZoom: () => 2,
    getCenter: () => ({ lat: 15, lng: 370 }),
    project: (latlng) => {
      const lat = Array.isArray(latlng) ? latlng[0] : latlng.lat;
      const lng = Array.isArray(latlng) ? latlng[1] : latlng.lng;
      return { x: lng * scale4326, y: -lat * scale4326 };
    },
  };

  const orthoCamera = computeLeafletCamera(mockOrthoMap, { width: 800, height: 600 }, true);
  assert.equal(orthoCamera.isEquirectangular, true);
  assert.equal(orthoCamera.longitude, 10);
  assert.equal(orthoCamera.latitude, 15);
  assert.ok(Math.abs(Math.pow(2, orthoCamera.orthoZoomX) - scale4326) < 1e-6);
  assert.ok(Math.abs(Math.pow(2, orthoCamera.orthoZoomY) - scale4326) < 1e-6);

  // Mock EPSG:3857 Leaflet map at zoom 3 -> deck.gl MapView zoom is 2 (512px vs 256px tiles)
  const mockMercatorMap = {
    getZoom: () => 3,
    getCenter: () => ({ lat: 90, lng: -190 }),
    project: (latlng) => {
      const lat = Array.isArray(latlng) ? latlng[0] : latlng.lat;
      const lng = Array.isArray(latlng) ? latlng[1] : latlng.lng;
      const clampedLat = Math.max(-85.051128, Math.min(85.051128, lat));
      const rad = (clampedLat * Math.PI) / 180;
      const mercY = Math.log(Math.tan(Math.PI / 4 + rad / 2));
      const worldPx = 256 * Math.pow(2, 3);
      return {
        x: ((lng + 180) / 360) * worldPx,
        y: (0.5 - mercY / (2 * Math.PI)) * worldPx,
      };
    },
  };

  const mercCamera = computeLeafletCamera(mockMercatorMap, { width: 800, height: 600 }, false);
  assert.equal(mercCamera.isEquirectangular, false);
  assert.equal(mercCamera.deckMercatorZoom, 2);
  assert.equal(mercCamera.longitude, 170);
  assert.equal(mercCamera.latitude, 85.051128);
  assert.ok(mercCamera.pixelsPerMercatorUnit < 0);
});

test('color parsing, style defaults, and WebGL2 probe behave safely in Node', () => {
  assert.deepEqual(parseColorToRGBA('rgb(24, 245, 216)'), [24, 245, 216, 255]);
  assert.deepEqual(parseColorToRGBA('not-a-color', [1, 2, 3, 255], 0.5), [1, 2, 3, 128]);
  assert.equal(normalizeLongitude(190), -170);

  const styles = resolvePolygonStyles({ baseFillColor: '#ffffff', baseFillOpacity: 0.5 });
  assert.deepEqual(styles.baseFillColor, [255, 255, 255, 128]);
  assert.equal(isWebGL2Available(), false);
});

test('buildGridVertexColors keeps NaN missing cells transparent instead of zero-colored', () => {
  const values = new Float32Array([0, Number.NaN]);
  const colors = buildGridVertexColors(values, 0, 1, () => 'rgb(255, 0, 0)');
  assert.deepEqual(Array.from(colors.slice(0, 4)), [255, 0, 0, 255]);
  assert.deepEqual(Array.from(colors.slice(16, 20)), [0, 0, 0, 0]);
});

test('ICVGRID2 codec decodes uniform-nw, mixed-resolution bounds, and detects idDigest mismatch', () => {
  const geomBuffer = encodeBinaryGridTestFrame(
    {
      format: 'map-grid-v2',
      relationName: 'climate_half_deg',
      header: ['id', 'geometry', 'tp_4'],
      part: 'geometry',
      rowCount: 2,
      geometryMode: 'uniform-nw',
      cellSize: [0.5, 0.5],
      idType: 'int32',
      idDigest: 4242,
      hasIds: true,
      hasCoords: true,
      hasValues: false,
      featureName: '',
      featureRange: [0, 0],
    },
    [new Int32Array([101, 102]), new Float32Array([52.0, 10.0, 52.0, 10.5])],
  );

  const valsBuffer = encodeBinaryGridTestFrame(
    {
      format: 'map-grid-v2',
      relationName: 'climate_half_deg',
      header: ['id', 'geometry', 'tp_4'],
      part: 'values',
      rowCount: 2,
      geometryMode: 'uniform-nw',
      cellSize: [0, 0],
      idType: 'int32',
      idDigest: 4242,
      hasIds: false,
      hasCoords: false,
      hasValues: true,
      featureName: 'tp_4',
      featureRange: [0.2, 0.8],
    },
    [new Float32Array([0.2, Number.NaN])],
  );

  const geomFrame = parseBinaryGridFrame(geomBuffer);
  const valsFrame = parseBinaryGridFrame(valsBuffer);
  const packedGeom = buildPackedGeometry(geomFrame);
  const combined = combineGeometryAndValues(packedGeom, valsFrame);

  assert.ok(combined);
  assert.equal(combined.buffers.cellCount, 2);
  assert.deepEqual(Array.from(combined.buffers.positions.slice(0, 8)), [
    10.0, 52.0,
    10.5, 52.0,
    10.5, 51.5,
    10.0, 51.5,
  ]);
  const key0 = computeGridCellKey(51.75, 10.25, 0.5, 0.5);
  const cell0 = combined.getCellAt(key0);
  assert.equal(cell0?.rowID, 101);
  assert.ok(Math.abs((cell0?.feature ?? 0) - 0.2) < 1e-6);

  // Mismatched idDigest forces safe fallback
  const mismatch = combineGeometryAndValues(packedGeom, { ...valsFrame, idDigest: 9999 });
  assert.equal(mismatch, null);

  // Variable-resolution bounds mode
  const mixedBuffer = encodeBinaryGridTestFrame(
    {
      format: 'map-grid-v2',
      relationName: 'mixed_res',
      header: ['id', 'geometry', 'val'],
      part: 'full',
      rowCount: 2,
      geometryMode: 'bounds',
      cellSize: [1.0, 1.0],
      idType: 'int32',
      idDigest: 7,
      hasIds: true,
      hasCoords: true,
      hasValues: true,
      featureName: 'val',
      featureRange: [1, 2],
    },
    [
      new Int32Array([1, 2]),
      new Float32Array([11.0, 10.0, 20.0, 21.0, 11.0, 9.5, 21.0, 22.5]),
      new Float32Array([1.0, 2.0]),
    ],
  );
  const mixedFrame = parseBinaryGridFrame(mixedBuffer);
  const mixedPacked = combineGeometryAndValues(buildPackedGeometry(mixedFrame), mixedFrame);
  assert.ok(mixedPacked);
  const hitCell2 = mixedPacked.getCellAt(-1, 10.2, 22.0);
  assert.equal(hitCell2?.rowID, 2);
  assert.equal(hitCell2?.feature, 2.0);
});

test('valueToLutIndex clamps out-of-range values to [0, 255] and maps zero span (invSpan = 0) to 128', () => {
  const invSpan = 255 / 10; // minValue = 10, maxValue = 20
  assert.equal(valueToLutIndex(10, 10, invSpan), 0);
  assert.equal(valueToLutIndex(15, 10, invSpan), 128);
  assert.equal(valueToLutIndex(20, 10, invSpan), 255);
  assert.equal(valueToLutIndex(-50, 10, invSpan), 0);
  assert.equal(valueToLutIndex(999, 10, invSpan), 255);
  assert.equal(valueToLutIndex(42, 42, 0), 128);
  assert.equal(valueToLutIndex(42, 42, -1), 128);
});

function createMockCanvasAndMap() {
  const arcCalls = [];
  const fillTextCalls = [];
  const fillStyles = [];
  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textBaseline: 'alphabetic',
    textAlign: 'start',
    save() {},
    restore() {},
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    arc(x, y, r, start, end) {
      arcCalls.push({ x, y, r, start, end });
    },
    roundRect() {},
    rect() {},
    measureText(text) {
      return { width: text.length * 7 };
    },
    fillText(text, x, y) {
      fillTextCalls.push({ text, x, y, fillStyle: this.fillStyle });
    },
    fill() {
      fillStyles.push(this.fillStyle);
    },
    stroke() {},
    clip() {},
  };
  const mockCanvas = {
    width: 400,
    height: 300,
    style: {},
    getContext(type) {
      return type === '2d' ? mockCtx : null;
    },
  };
  const scale = (256 * Math.pow(2, 2)) / 180;
  const projectPoint = (latlng) => {
    const lat = Array.isArray(latlng) ? latlng[0] : latlng.lat;
    const lng = Array.isArray(latlng) ? latlng[1] : latlng.lng;
    return { x: lng * scale, y: -lat * scale };
  };
  const mockMap = {
    getZoom: () => 2,
    getCenter: () => ({ lat: 0, lng: 0 }),
    project: projectPoint,
    latLngToContainerPoint: (latlng) => {
      const pt = projectPoint(latlng);
      return { x: 200 + pt.x, y: 150 + pt.y };
    },
  };
  return { mockCanvas, mockCtx, mockMap, arcCalls, fillTextCalls, fillStyles };
}

test('Canvas2DGridRenderer deduplicates lazy color LUT builds across setGridBuffers + setColorMap', () => {
  const { mockCanvas, mockMap } = createMockCanvasAndMap();
  const renderer = new Canvas2DGridRenderer({ canvas: mockCanvas });
  renderer.updateViewport(mockMap, { width: 400, height: 300 }, true);

  const buffers = buildGridCellBuffers(
    new Map([
      [1, { topLeft: [10, 10], feature: 0.2 }],
      [2, { topLeft: [12, 12], feature: 0.8 }],
    ]),
    { lat: 1, lng: 1 },
  );

  let colorMapCalls = 0;
  const spyColorMap = (value) => {
    colorMapCalls++;
    const channel = Math.round(Math.max(0, Math.min(1, value)) * 255);
    return `rgb(${channel}, 0, 0)`;
  };

  renderer.setGridBuffers(buffers);
  renderer.setColorMap(spyColorMap);
  assert.equal(colorMapCalls, 0, 'LUT must not build eagerly before render()');

  renderer.render();
  assert.equal(colorMapCalls, 256, 'render() must build the 256-entry LUT exactly once');

  // Re-setting the identical colorMap reference should be a no-op on subsequent renders.
  renderer.setColorMap(spyColorMap);
  renderer.render();
  assert.equal(colorMapCalls, 256, 'unchanged colorMap reference must not rebuild LUT');

  // Updating gridBuffers while keeping the same colorMap reference must mark colorsDirty
  // and rebuild the LUT against the new buffer domain on the next render().
  const updatedBuffers = buildGridCellBuffers(
    new Map([
      [1, { topLeft: [10, 10], feature: 10 }],
      [2, { topLeft: [12, 12], feature: 20 }],
    ]),
    { lat: 1, lng: 1 },
  );
  renderer.setGridBuffers(updatedBuffers);
  renderer.setColorMap(spyColorMap);
  assert.equal(colorMapCalls, 256, 'still lazy before render()');
  renderer.render();
  assert.equal(colorMapCalls, 512, 'new gridBuffers domain triggers one fresh LUT build on render()');
});

test('BaseGridRenderer.getHoveredCountryId() resets to -1 when setCountriesData() is called', () => {
  const { mockCanvas, mockMap } = createMockCanvasAndMap();
  const renderer = new Canvas2DGridRenderer({ canvas: mockCanvas });
  renderer.updateViewport(mockMap, { width: 400, height: 300 }, true);

  const featureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: 'Alpha', iso_a3: 'ALP' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
        },
      },
    ],
  };

  renderer.setCountriesData(featureCollection);
  assert.equal(renderer.getHoveredCountryId(), -1);

  renderer.setHoveredCountry(1);
  assert.equal(renderer.getHoveredCountryId(), 1);

  // Reloading or clearing countries data resets hover state to -1.
  renderer.setCountriesData(featureCollection);
  assert.equal(renderer.getHoveredCountryId(), -1);
});

test('createBoundedInflightCache enforces LRU entry/byte limits and preserves LRU order on peek()', () => {
  const cache = createBoundedInflightCache({
    maxEntries: 3,
    maxBytes: 100,
    ttlMs: 60_000,
  });

  cache.set('/url-1', { id: 1 }, 30);
  cache.set('/url-2', { id: 2 }, 30);
  cache.set('/url-3', { id: 3 }, 30);
  assert.deepEqual(cache.getStats(), { size: 3, totalBytes: 90, inflightCount: 0 });

  // peek() reads without promoting /url-1 in LRU order
  assert.deepEqual(cache.peek('/url-1'), { id: 1 });
  // get() promotes /url-1 to MRU, leaving /url-2 as the oldest entry
  assert.deepEqual(cache.get('/url-1'), { id: 1 });

  // Adding a 4th entry (20 bytes) exceeds both maxEntries (3) and maxBytes (90 + 20 > 100),
  // evicting /url-2 first (oldest), leaving /url-3, /url-1, /url-4 (80 bytes total).
  cache.set('/url-4', { id: 4 }, 20);
  assert.equal(cache.peek('/url-2'), undefined);
  assert.deepEqual(cache.peek('/url-3'), { id: 3 });
  assert.deepEqual(cache.peek('/url-1'), { id: 1 });
  assert.deepEqual(cache.peek('/url-4'), { id: 4 });
  assert.deepEqual(cache.getStats(), { size: 3, totalBytes: 80, inflightCount: 0 });

  // Inserting a 60-byte entry requires evicting both /url-3 (30B) and /url-1 (30B) to fit 100B budget
  cache.set('/url-5', { id: 5 }, 60);
  assert.equal(cache.peek('/url-3'), undefined);
  assert.equal(cache.peek('/url-1'), undefined);
  assert.deepEqual(cache.peek('/url-4'), { id: 4 });
  assert.deepEqual(cache.peek('/url-5'), { id: 5 });
  assert.deepEqual(cache.getStats(), { size: 2, totalBytes: 80, inflightCount: 0 });
});

test('createBoundedInflightCache deduplicates in-flight fetches and refcounts subscriber AbortSignals', async () => {
  const cache = createBoundedInflightCache();
  let loaderCalls = 0;
  let capturedSignals = [];
  let resolveLoader;

  const loader = (signal, store) => {
    loaderCalls += 1;
    capturedSignals.push(signal);
    return new Promise((resolve) => {
      resolveLoader = (value) => {
        store(value, 64);
        resolve(value);
      };
    });
  };

  const sub1 = new AbortController();
  const sub2 = new AbortController();

  const p1 = cache.fetch('/api/shared', loader, sub1.signal);
  const p2 = cache.fetch('/api/shared', loader, sub2.signal);

  assert.equal(loaderCalls, 1, 'concurrent subscribers must share a single loader execution');
  assert.equal(cache.getStats().inflightCount, 1);

  // Aborting subscriber 1 resolves p1 to undefined without aborting the shared request
  sub1.abort();
  assert.equal(await p1, undefined);
  assert.equal(capturedSignals[0].aborted, false, 'shared AbortSignal must remain active while sub2 is waiting');

  resolveLoader({ ok: true });
  assert.deepEqual(await p2, { ok: true });
  assert.deepEqual(cache.peek('/api/shared'), { ok: true });

  // When ALL subscribers abort an in-flight request, the underlying signal aborts and
  // a subsequent fetch starts a fresh loader execution immediately.
  const sub3 = new AbortController();
  const sub4 = new AbortController();
  const p3 = cache.fetch('/api/cancel-all', loader, sub3.signal);
  const p4 = cache.fetch('/api/cancel-all', loader, sub4.signal);
  assert.equal(loaderCalls, 2);

  sub3.abort();
  assert.equal(capturedSignals[1].aborted, false);
  sub4.abort();
  assert.equal(capturedSignals[1].aborted, true, 'shared AbortSignal must abort when last subscriber aborts');
  assert.equal(await p3, undefined);
  assert.equal(await p4, undefined);
  assert.equal(cache.getStats().inflightCount, 0);

  // Subsequent fetch starts a new loader call instead of attaching to the aborted entry
  const sub5 = new AbortController();
  const p5 = cache.fetch('/api/cancel-all', loader, sub5.signal);
  assert.equal(loaderCalls, 3);
  resolveLoader({ fresh: true });
  assert.deepEqual(await p5, { fresh: true });
});

test('clearAllBoundedCaches and clearAllBoundedCachesForUrl evict across registered cache instances', () => {
  const jsonCache = createBoundedInflightCache();
  const binaryCache = createBoundedInflightCache({
    deriveEvictionUrls: (url) => [`${url}&part=geometry`, `${url}&part=values`],
  });

  const baseUrl = '/api/getDataFromDB?relationName=r&feature=f';
  jsonCache.set(baseUrl, { rows: 10 }, 16);
  jsonCache.set('/api/other', { rows: 5 }, 16);
  binaryCache.set(`${baseUrl}&part=geometry`, { geom: true }, 32);
  binaryCache.set(`${baseUrl}&part=values`, { vals: true }, 32);

  clearAllBoundedCachesForUrl(baseUrl);
  assert.equal(jsonCache.peek(baseUrl), undefined);
  assert.deepEqual(jsonCache.peek('/api/other'), { rows: 5 });
  assert.equal(binaryCache.peek(`${baseUrl}&part=geometry`), undefined);
  assert.equal(binaryCache.peek(`${baseUrl}&part=values`), undefined);

  clearAllBoundedCaches();
  assert.equal(jsonCache.peek('/api/other'), undefined);
  assert.equal(jsonCache.getStats().size, 0);
  assert.equal(binaryCache.getStats().size, 0);
});

test('computeGridCellKeyFromTopLeft matches computeGridCellKey for snapped top-left coordinates', () => {
  const cellLat = 0.25;
  const cellLng = 0.5;
  for (const [lat, lng] of [
    [52.37, 13.41],
    [-33.86, 151.21],
    [0.01, -0.01],
    [-89.9, -179.9],
    [89.8, 179.6],
  ]) {
    const snappedLat = Math.floor(lat / cellLat) * cellLat + cellLat;
    const snappedLng = Math.floor(lng / cellLng) * cellLng;
    assert.equal(
      computeGridCellKeyFromTopLeft(snappedLat, snappedLng, cellLat, cellLng),
      computeGridCellKey(lat, lng, cellLat, cellLng),
    );
  }
});

test('BaseGridRenderer.hitTestPoint returns topmost overlapping interactive point and respects radiusPx and interactive flags', () => {
  const { mockCanvas, mockMap } = createMockCanvasAndMap();
  const renderer = new Canvas2DGridRenderer({ canvas: mockCanvas });

  assert.equal(renderer.hitTestPoint(0, 0, mockMap), null);

  const first = {
    lat: 0,
    lng: 0,
    radiusPx: 10,
    fillColor: [255, 0, 0, 255],
    payload: { id: 'first' },
  };
  const second = {
    lat: 0,
    lng: 0,
    radiusPx: 10,
    fillColor: [0, 255, 0, 255],
    payload: { id: 'second' },
  };
  const nonInteractiveWithFlag = {
    lat: 0,
    lng: 0,
    radiusPx: 12,
    fillColor: [0, 0, 255, 255],
    interactive: false,
    payload: { id: 'blocked' },
  };
  const capitalDotWithoutPayload = {
    lat: 0,
    lng: 0,
    radiusPx: 12,
    fillColor: [0, 0, 0, 255],
  };

  renderer.setPointsData([first, second, nonInteractiveWithFlag, capitalDotWithoutPayload]);

  // Reverse draw order skips non-interactive points and returns the topmost interactive point (`second`).
  assert.equal(renderer.hitTestPoint(0, 0, mockMap), second);
  // Outside radiusPx -> null.
  assert.equal(renderer.hitTestPoint(10, 10, mockMap), null);

  // Explicit interactive: true works even without payload.
  const explicitInteractive = {
    lat: 0,
    lng: 0,
    radiusPx: 8,
    fillColor: [255, 255, 0, 255],
    interactive: true,
  };
  renderer.setPointsData([first, explicitInteractive]);
  assert.equal(renderer.hitTestPoint(0, 0, mockMap), explicitInteractive);
});

test('Canvas2DGridRenderer draws pointsData (circle + stroke) and labelsData (pill + text) without errors', () => {
  const { mockCanvas, mockMap, arcCalls, fillTextCalls } = createMockCanvasAndMap();
  const renderer = new Canvas2DGridRenderer({ canvas: mockCanvas });
  renderer.updateViewport(mockMap, { width: 400, height: 300 }, true);

  renderer.setPointsData([
    {
      lat: 0,
      lng: 0,
      radiusPx: 10,
      fillColor: [255, 0, 0, 255],
      strokeColor: [0, 0, 0, 180],
      strokeWidth: 1,
      interactive: true,
      payload: { id: 1 },
    },
    {
      lat: 0,
      lng: 0,
      radiusPx: 0,
      fillColor: [0, 0, 0, 255],
      interactive: false,
    },
  ]);
  renderer.setLabelsData([{ lat: 0, lng: 0, text: 'Berlin' }]);

  renderer.render();

  assert.equal(arcCalls.length, 1, 'should draw circle and skip zero-radius point');
  assert.equal(arcCalls[0].r, 10);
  assert.equal(fillTextCalls.length, 1);
  assert.equal(fillTextCalls[0].text, 'Berlin');
});
