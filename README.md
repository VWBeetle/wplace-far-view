# wplace-far-view
A userscript that keeps artwork visible when zooming farther out on wplace.live.

## Features
* Keeps Wplace artwork visible at a more distant zoom level
* Uses real MapLibre image layers so the artwork moves and scales with the map
* Preloads the artwork before Wplace's native cutoff to avoid a blank gap while zooming out

## Requirements
This script requires a userscript manager. It has been tested with:
* Tampermonkey

## Installation
1. Install Tampermonkey in your browser
2. Click [this link](https://raw.githubusercontent.com/vwbeetle/wplace-far-view/main/wplace-far-view.user.js) and Tampermonkey should prompt you to install the script
3. Reload wplace.live

Alternatively:

1. Install Tampermonkey
2. Open the Tampermonkey dashboard
3. Create a new script
4. Paste the contents of wplace-far-view.user.js
5. Click save
6. Reload wplace.live

## How It Works
Wplace normally stops displaying its artwork tiles after you zoom out past a certain point. This script adds the same tiles back as map-aligned image layers so you can zoom out a bit further. Because they are part of the map, they continue to pan and scale correctly instead of remaining fixed on the screen.

## Limitations
* Currently extends artwork visibility by one zoom level
* Loading a distant view can briefly increase network and memory usage

## License
MIT License
