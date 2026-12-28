# Phosphor workspace icons

The fourteen unmodified SVGs use Phosphor's Regular weight. Their upstream repository,
exact revision, original paths and SHA-256 hashes are recorded in `provenance.json`.
The upstream MIT license is included in `LICENSE`.

`icons.css` embeds URL-encoded copies of these SVGs as CSS masks. It is imported
by the application's existing CSS bundle; icons require no remote requests, icon
font, JavaScript runtime package or additional application bundle. Update the
encoded masks together with their source SVGs when changing this subset.

`ReviewProjectWeb.Hologram.Icon` renders the shared icon component on Hologram
pages. The surrounding button supplies its accessible name and hover title;
the icon itself is decorative.
