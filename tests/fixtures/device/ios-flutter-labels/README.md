# iOS Flutter button-label fixtures (mobile-mcp 1.0.21)

Real captures from the pinned engine, mobile-mcp 1.0.21 bundling mobilecli 1.0.25, taken 2026-12-22 on an iPhone 17 simulator (iOS 26.5) with Flutter 3.47.7 debug builds of `flutter create` apps. On such a build mobilecli builds its element list from Flutter semantics and drops the label of every FloatingActionButton and of an IconButton labelled only by a tooltip (#606, upstream [mobilecli#643](https://github.com/mobile-next/mobilecli/issues/643)); its raw XCUITest tree still has the label on a node with the same frame.

Each pair is one screen read twice: `<name>.json-format.txt` is the text `mobile_list_elements_on_screen` answers with `format: "json"`, and `<name>.raw-format.json` is the tree it answers with `format: "raw"` (the tool returns it as a JSON string, which the client parses into this object). Both were rebuilt from mobilecli's direct `dump ui` output with mobile-mcp 1.0.21's own code: the element list through its `formatElements`, unchanged; the raw tree trimmed to the nodes with a label and their ancestors, so the nesting depth is real but unlabelled leaves are gone.

- `stock.*`: the stock counter app. The `+` FloatingActionButton (`tooltip: 'Increment'`) is a bare `Button` in the list and `Increment` (elementType 9) in the raw tree.
- `fab.*`: FloatingActionButton variants (`FabText`, `FabBoth` with tooltip `FabTip`, `FabSem`), all bare in the list; a `Tooltip(message: 'TipOnly')` around an ElevatedButton `Wrapped`, which the list keeps and the raw tree reports twice at one frame (`TipOnly` as Other, elementType 1, and `Wrapped` as Button, elementType 9); an IconButton with `semanticLabel: 'IconSem'`, kept in both; and the `Increment` FAB.

Used by `tests/unit/device/raw-label-recovery.test.js` and `tests/unit/device/bridge.test.js` (#606).
