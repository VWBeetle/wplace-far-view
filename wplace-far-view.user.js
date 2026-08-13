// ==UserScript==
// @name         Wplace Far View
// @namespace    https://github.com/VWBeetle/wplace-far-view
// @version      1.0.0
// @author       VWBeetle
// @license      MIT
// @description  Keeps Wplace artwork visible when zooming farther out
// @homepageURL  https://github.com/VWBeetle/wplace-far-view
// @supportURL   https://github.com/VWBeetle/wplace-far-view/issues
// @downloadURL  https://raw.githubusercontent.com/VWBeetle/wplace-far-view/main/wplace-far-view.user.js
// @updateURL    https://raw.githubusercontent.com/VWBeetle/wplace-far-view/main/wplace-far-view.user.js
// @match        https://wplace.live/*
// @run-at       document-start
// @sandbox      raw
// @grant        none
// @noframes
// ==/UserScript==

(function() {
  "use strict";

  // Begin loading before Wplace hides its native artwork. The Far View layers
  // overlap the native layer briefly so there is no blank zoom interval while
  // the replacement images load.
  const FAR_VIEW_MIN_ZOOM = 9;
  const FAR_VIEW_MAX_ZOOM = 11;
  const PRELOAD_MAX_ZOOM = 11.5;
  const ARTWORK_TILE_ZOOM = 11;
  const TILE_COUNT = 2 ** ARTWORK_TILE_ZOOM;
  const TILE_URL_ROOT = "https://backend.wplace.live/files/s0/tiles";
  const SOURCE_PREFIX = "wplace-far-view-source-";
  const LAYER_PREFIX = "wplace-far-view-layer-";
  const MAX_VISIBLE_TILES = 96;
  const MAP_WAIT_MS = 20_000;
  const LATE_CAPTURE_MS = 2_000;

  let map;
  let enabled = true;
  let refreshFrame = 0;

  const managedTiles = new Map();
  const earlyMapPromise = captureMapDuringConstruction(MAP_WAIT_MS);

  void bootstrap();

  async function bootstrap() {
    try {
      const canvas = await waitForMapCanvas(MAP_WAIT_MS);
      if (!canvas) throw new Error("Wplace map canvas was not found");

      map = await Promise.race([earlyMapPromise, delay(100).then(() => null)]);
      if (!map) map = await captureExistingMap(LATE_CAPTURE_MS);
      if (!map) map = await earlyMapPromise;
      if (!map) throw new Error("Wplace map instance was not found");

      registerMapListeners();
      exposeApi();
      refreshTiles();
      console.info(`[Wplace Far View] Ready ${JSON.stringify(getStatus())}`);
    } catch (error) {
      console.warn("[Wplace Far View] Could not start:", error);
    }
  }

  function captureMapDuringConstruction(timeoutMs) {
    return new Promise((resolve) => {
      const originalBind = Function.prototype.bind;
      let settled = false;
      let timeout;

      const finish = (instance) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (Function.prototype.bind === bindWrapper) {
          Function.prototype.bind = originalBind;
        }
        resolve(instance);
      };

      const bindWrapper = function(...args) {
        const boundFunction = Reflect.apply(originalBind, this, args);
        const instance = args[0];
        if (looksLikeMapInstance(instance)) finish(instance);
        return boundFunction;
      };

      Function.prototype.bind = bindWrapper;
      timeout = setTimeout(() => finish(null), timeoutMs);
    });
  }

  function captureExistingMap(timeoutMs) {
    return new Promise((resolve) => {
      const originalCall = Function.prototype.call;
      const originalApply = Function.prototype.apply;
      let settled = false;
      let timeout;

      const finish = (instance) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (Function.prototype.call === callWrapper) {
          Function.prototype.call = originalCall;
        }
        if (Function.prototype.apply === applyWrapper) {
          Function.prototype.apply = originalApply;
        }
        resolve(instance);
      };

      const callWrapper = function(thisArgument, ...args) {
        if (looksLikeMapInstance(thisArgument)) finish(thisArgument);
        return Reflect.apply(originalCall, this, [thisArgument, ...args]);
      };

      const applyWrapper = function(thisArgument, args) {
        if (looksLikeMapInstance(thisArgument)) finish(thisArgument);
        return Reflect.apply(originalApply, this, [thisArgument, args]);
      };

      Function.prototype.call = callWrapper;
      Function.prototype.apply = applyWrapper;
      timeout = setTimeout(() => finish(null), timeoutMs);
      window.dispatchEvent(new Event("resize"));
    });
  }

  function looksLikeMapInstance(instance) {
    if (!instance || typeof instance !== "object") return false;
    const container = instance._container;
    if (!container?.classList?.contains("maplibregl-map")) return false;

    return [
      "addLayer",
      "addSource",
      "getBounds",
      "getCanvas",
      "getCenter",
      "getLayer",
      "getSource",
      "getStyle",
      "getZoom",
      "on",
      "project",
      "removeLayer",
      "removeSource"
    ].every((method) => typeof instance[method] === "function");
  }

  function waitForMapCanvas(timeoutMs) {
    const existing = document.querySelector(".maplibregl-canvas");
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        const canvas = document.querySelector(".maplibregl-canvas");
        if (!canvas) return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve(canvas);
      });

      observer.observe(document.documentElement, { childList: true, subtree: true });
      const timeout = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, timeoutMs);
    });
  }

  function registerMapListeners() {
    map.on("moveend", scheduleRefresh);
    map.on("zoomend", scheduleRefresh);
    map.on("styledata", scheduleRefresh);
  }

  function scheduleRefresh() {
    if (refreshFrame) return;
    refreshFrame = requestAnimationFrame(() => {
      refreshFrame = 0;
      refreshTiles();
    });
  }

  function refreshTiles() {
    if (!map?.getStyle?.()) return;

    if (!shouldLoadFarView()) {
      removeAllTiles();
      return;
    }

    const visibleTiles = getVisibleTiles();
    const wantedKeys = new Set(visibleTiles.map((tile) => tile.key));

    for (const tile of visibleTiles) addTile(tile);

    for (const [key, tile] of managedTiles) {
      if (!wantedKeys.has(key)) removeTile(tile);
    }
  }

  function shouldLoadFarView() {
    if (!enabled || !map) return false;
    const zoom = map.getZoom();
    return zoom < PRELOAD_MAX_ZOOM && zoom >= FAR_VIEW_MIN_ZOOM;
  }

  function shouldShowFarView() {
    if (!enabled || !map) return false;
    const zoom = map.getZoom();
    return zoom < FAR_VIEW_MAX_ZOOM && zoom >= FAR_VIEW_MIN_ZOOM;
  }

  function getVisibleTiles() {
    const bounds = map.getBounds();
    const center = map.getCenter();
    const margin = 1;
    const north = Math.min(85.05112878, bounds.getNorth());
    const south = Math.max(-85.05112878, bounds.getSouth());
    const west = bounds.getWest();
    const east = bounds.getEast() < west ? bounds.getEast() + 360 : bounds.getEast();
    const minX = Math.floor(longitudeToTileX(west)) - margin;
    const maxX = Math.floor(longitudeToTileX(east)) + margin;
    const minY = Math.max(0, Math.floor(latitudeToTileY(north)) - margin);
    const maxY = Math.min(TILE_COUNT - 1, Math.floor(latitudeToTileY(south)) + margin);
    const centerX = longitudeToTileX(center.lng);
    const centerY = latitudeToTileY(center.lat);
    const tiles = [];

    for (let rawX = minX; rawX <= maxX; rawX += 1) {
      const x = positiveModulo(rawX, TILE_COUNT);
      for (let y = minY; y <= maxY; y += 1) {
        tiles.push({
          key: `${x}/${y}`,
          x,
          y,
          rawX,
          distance: Math.hypot(rawX + 0.5 - centerX, y + 0.5 - centerY)
        });
      }
    }

    tiles.sort((a, b) => a.distance - b.distance);
    return tiles.slice(0, MAX_VISIBLE_TILES);
  }

  function addTile(tile) {
    if (managedTiles.has(tile.key)) return;

    const suffix = `${tile.x}-${tile.y}`;
    const sourceId = `${SOURCE_PREFIX}${suffix}`;
    const layerId = `${LAYER_PREFIX}${suffix}`;

    try {
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, {
          type: "image",
          url: `${TILE_URL_ROOT}/${tile.x}/${tile.y}.png`,
          coordinates: getTileCoordinates(tile.rawX, tile.y)
        });
      }

      if (!map.getLayer(layerId)) {
        map.addLayer({
          id: layerId,
          type: "raster",
          source: sourceId,
          minzoom: FAR_VIEW_MIN_ZOOM,
          maxzoom: FAR_VIEW_MAX_ZOOM,
          paint: {
            "raster-fade-duration": 0,
            "raster-opacity": 1,
            "raster-resampling": "linear"
          }
        });
      }

      managedTiles.set(tile.key, { key: tile.key, layerId, sourceId });
    } catch (error) {
      console.debug(`[Wplace Far View] Could not add tile ${tile.key}`, error);
    }
  }

  function removeTile(tile) {
    try {
      if (map.getLayer(tile.layerId)) map.removeLayer(tile.layerId);
      if (map.getSource(tile.sourceId)) map.removeSource(tile.sourceId);
    } catch (error) {
      console.debug(`[Wplace Far View] Could not remove tile ${tile.key}`, error);
    } finally {
      managedTiles.delete(tile.key);
    }
  }

  function removeAllTiles() {
    for (const tile of Array.from(managedTiles.values())) removeTile(tile);
  }

  function getTileCoordinates(x, y) {
    const west = tileXToLongitude(x);
    const east = tileXToLongitude(x + 1);
    const north = tileYToLatitude(y);
    const south = tileYToLatitude(y + 1);
    return [
      [west, north],
      [east, north],
      [east, south],
      [west, south]
    ];
  }

  function longitudeToTileX(longitude) {
    return ((longitude + 180) / 360) * TILE_COUNT;
  }

  function latitudeToTileY(latitude) {
    const radians = (latitude * Math.PI) / 180;
    return (
      (1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) /
      2
    ) * TILE_COUNT;
  }

  function tileXToLongitude(x) {
    return (x / TILE_COUNT) * 360 - 180;
  }

  function tileYToLatitude(y) {
    const mercator = Math.PI * (1 - (2 * y) / TILE_COUNT);
    return (Math.atan(Math.sinh(mercator)) * 180) / Math.PI;
  }

  function positiveModulo(value, divisor) {
    return ((value % divisor) + divisor) % divisor;
  }

  function setEnabled(state) {
    enabled = Boolean(state);
    refreshTiles();
  }

  function getStatus() {
    return {
      enabled,
      maxZoom: FAR_VIEW_MAX_ZOOM,
      minZoom: FAR_VIEW_MIN_ZOOM,
      preloadMaxZoom: PRELOAD_MAX_ZOOM,
      strategy: "maplibre-image-layers",
      tiles: managedTiles.size,
      visible: shouldShowFarView(),
      zoom: map.getZoom()
    };
  }

  function exposeApi() {
    window.wplaceFarView = {
      disable: () => setEnabled(false),
      enable: () => setEnabled(true),
      getStatus,
      refresh: refreshTiles
    };
  }

  function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
})();
