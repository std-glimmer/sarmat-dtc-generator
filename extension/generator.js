// Firefox uses browser.* for promises. Chromium exposes the same MV3 calls on chrome.*.
const extensionAPI = globalThis.browser ?? globalThis.chrome;
const load = async (name) => {
    const response = await fetch(extensionAPI.runtime.getURL(name));
    if (!response.ok) throw Error(name);
    return response;
};
const terrain = load('terrain.gz').then(async (response) => {
    const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
    return new Uint16Array(await new Response(stream).arrayBuffer());
});

async function generate(snapshot, type, spawn, options) {
    const heights = await terrain;
    const { status } = snapshot;
    const [lon, east, north] = status.theatre === 'Syria' ? [39, 282801, -3879866] : [33, -99517, -4998115];
    const projection = proj4(`+proj=tmerc +lon_0=${lon} +x_0=${east} +y_0=${north} +k=0.9996 +ellps=WGS84`);
    let missing = false;
    function coordinates(x, z) {
        const [lng, lat] = projection.inverse([z, x]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw Error('Invalid coordinates');
        const u = Math.floor(((lng + 180) / 360) * 65536) - 151 * 256;
        const v = Math.floor((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) * 32768) - 91 * 256;
        const height = u >= 0 && u < 2816 && v >= 0 ? heights[v * 2816 + u] : undefined;
        if (height === undefined) missing = true;
        return { lat, lng, height: height ?? 0 };
    }
    const result = DTC.build(snapshot, type, coordinates, spawn, options);
    return { ...result, missing };
}
