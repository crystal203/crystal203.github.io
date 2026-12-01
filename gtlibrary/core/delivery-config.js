/* Bulk assets are omitted from Pages, but retained in Git.
 * Push asset changes FIRST, then pin BOTH bases to that public commit.
 * Keep cdnPrefixes in sync with the root _config.yml exclusions.
 * Localhost still reads local files for offline development. */
globalThis.GTDeliveryConfig = {
  cdnBase: 'https://cdn.jsdelivr.net/gh/crystal203/crystal203.github.io@e473d32d149f790e30d779f1bcd4a98862bbcf1b/gtlibrary/',
  rawBase: 'https://raw.githubusercontent.com/crystal203/crystal203.github.io/e473d32d149f790e30d779f1bcd4a98862bbcf1b/gtlibrary/',
  cdnPrefixes: ["gtatlas/assets/","gtasset/assets/","gtfx/assets/","gtaudio/assets/","gtmap/assets/packs/","gtmap/assets/textures/","resources/spine-expansion/","resources/illust-jp/"],
  cdnLocalPaths: [],
  cdnTimeoutMs: 8000
};
