export type Release = { version: string | null; title?: string; notes: { type: "new" | "improved" | "fixed"; text: string }[] };

export const releases: Release[] = [
  {
    version: "1.9.1",
    notes: [
      { type: "fixed", text: "Security: a file that is not a design export no longer has its first characters quoted in import_design_export's error. Only .json files of at most 256 MB are read. Reported by Tongzhao Liu." },
      { type: "fixed", text: "Security: place_image reads only .png, .jpg, .gif and .svg files of at most 20 MB, and gives one error for a missing file and a file of another kind, so it cannot be used to find out which files exist." },
      { type: "fixed", text: "Security: verify_code reads only source files of the framework it checks (.dart, .swift, .kt, .jsx, .tsx, .js, .ts or .html) and .css stylesheets, and runs a flutter path only when it names the flutter tool." },
      { type: "improved", text: "The website lists the code figmcp writes today; Android XML and Laravel are no longer shown as coming." },
    ],
  },
  {
    version: "1.9.0",
    notes: [
      { type: "new", text: "Jetpack Compose output: Android modules built with Compose get composables with Rows, Columns and FlowRows from auto layout, constraints in Boxes, selection state, text fields, and taps handed to a sealed action type. Phone frames are screens that scroll, keep pinned bars in place and leave room for the system bars." },
      { type: "new", text: "Compose: SVGs become vector drawables, image fills and rasterized layers become drawable resources named clear of the module's own, and fonts are listed for res/font. Tokens, fonts and text styles go in a DesignSystem.kt that later screens merge into instead of replacing." },
      { type: "new", text: "Compose: items built the same way are one loop over a list of what differs between them (texts, images, icons), and tapped items pass their index. Tapped icons carry a contentDescription for TalkBack." },
      { type: "new", text: "verify_code checks Compose: the generated code, or a composable of your project, compiled with Gradle and rendered with Paparazzi at the design size, then compared with Figma's render layer by layer and pixel by pixel. Needs JDK 17+ and the Android SDK, no emulator." },
      { type: "improved", text: "Flutter: screens share the controls planning Compose uses, with selection state, text fields, swap buttons and taps handed to an action type, and labels that meet a larger font end in an ellipsis instead of drawing over their neighbours." },
      { type: "fixed", text: "npm test runs on Node 22 and later, and the Flutter analyzer check no longer flags the Material import Flutter 3.50 deprecated; the generated code keeps it for older releases." },
    ],
  },
  {
    version: "1.8.2",
    notes: [
      { type: "improved", text: "Coverage says when the code draws a control as a plain element: a button, tab row or field the design has but the code renders as a div, which keyboard and screen-reader users cannot use." },
      { type: "improved", text: "Coverage reads like a review: controls are named by their text when layer names are generic, repeated controls are grouped (\"Add ×4\"), section headers are no longer listed as controls, and a selection the design draws counts as checked." },
      { type: "fixed", text: "A focus indicator turned off with outline-none was reported as visible; the check now compares only what shows." },
      { type: "fixed", text: "The keyboard check walks past scrolling areas Chrome makes focusable, so controls after a scrolling row are checked." },
      { type: "fixed", text: "Hostile handlers no longer break the keyboard check: dialogs are dismissed, navigation away is blocked, controls that vanish are skipped, and a handler that hangs is reported on its control while the rest of the results stand." },
      { type: "fixed", text: "A key handler on a div with role=button counts as activating it, and long pages say when the Tab walk stopped at 120 stops." },
      { type: "fixed", text: "SwiftUI: a button whose tap does nothing is listed as not working rather than checked, and a Dynamic Type run explains why its pixels differ from the design." },
    ],
  },
  {
    version: "1.8.1",
    notes: [
      { type: "fixed", text: "Security updates: the MCP SDK, zod, body-parser, qs, fast-uri and ip-address move to patched versions, and the package now requires them, so installs cannot pick a vulnerable release." },
    ],
  },
  {
    version: "1.8.0",
    notes: [
      { type: "new", text: "verify_code says what it did not check: every result has a coverage block listing, for each button, field, toggle or tab row, the states (pressed, disabled, focus, loading, error), keyboard and screen-reader behaviour no check covered, plus dark mode, other widths and text sizes, and right-to-left." },
      { type: "new", text: "Coverage tells states the design draws apart from states it never drew: a Disabled variant that exists but was not rendered, or a loading state missing from the design for the designer to add." },
      { type: "new", text: "React and HTML checks press Tab through the page: the Tab order, controls without a visible focus indicator, buttons Enter or Space does not activate, controls without an accessible name, and clickable elements the keyboard cannot reach." },
      { type: "improved", text: "Agents are told to hand the not-verified list back with the implementation, so a reviewer knows what is left to check. The plugin now exports every variant a component offers; reload it to get this." },
    ],
  },
  {
    version: "1.7.0",
    notes: [
      { type: "new", text: "SwiftUI output: projects with a Package.swift, .xcodeproj or .xcworkspace get SwiftUI views built the way a production screen is: press-style Buttons, selection with a sliding indicator, snapping carousels, LazyVGrid, pinned bars, Toggles, ProgressViews, calendars and loading placeholders." },
      { type: "new", text: "SwiftUI: fonts are named by PostScript face and scale with Dynamic Type, text keeps Figma's line boxes, and the design's variables become DesignTokens in a shared DesignSystem.swift." },
      { type: "new", text: "SwiftUI: images go into the project's asset catalog as image sets, and a Structure block names what each part is, how sure the detection is and the pattern the code uses." },
      { type: "new", text: "verify_code checks SwiftUI: the generated code, or a view of your project, compiled and rendered in the iOS simulator and compared with Figma's render. It can tap every button and render at other Dynamic Type sizes." },
      { type: "improved", text: "The plugin exports layers clipped out of their frame, so frames that hide part of their content convert faithfully." },
    ],
  },
  {
    version: "1.6.0",
    notes: [
      { type: "new", text: "React + Tailwind output for production: semantic markup (buttons, links, nav, headings), theme classes where they equal the design, design variables declared as CSS, Figma text styles as named class lists, and repeated items as data with .map()." },
      { type: "new", text: "HTML + Tailwind output: the same markup as a static fragment for sites without React." },
      { type: "new", text: "Desktop frames become web pages: bars and footers span the screen and the content stays in a centred column. page: false keeps the fixed artboard." },
      { type: "new", text: "verify_code checks React and HTML: the generated code, or a component or page of your project, rendered and compared with Figma's render layer by layer." },
      { type: "new", text: "Every tool has a title and annotations; the server has metadata, icons and ready-made prompts." },
      { type: "improved", text: "React: assets go to your project's public folder with a short content hash, so frames never overwrite each other's images." },
      { type: "improved", text: "React: fonts keep the axes Figma sets (optical size), and text keeps Figma's line boxes, wrapping and baselines." },
      { type: "fixed", text: "React: a paint bound to a colour variable uses the variable's value, so a stale stored colour no longer turns a page black." },
    ],
  },
  {
    version: "1.5.2",
    notes: [
      { type: "improved", text: "Clearer descriptions for remove_code_connect_map, get_variable_defs and import_design_export: what each one changes, when to use it, and what happens without the plugin." },
    ],
  },
  {
    version: "1.5.1",
    notes: [
      { type: "improved", text: "New figmcp logo: the plugin panel opens with the wordmark, in light and dark themes." },
      { type: "improved", text: "The README has a new banner and the tagline \"Design and code, locally.\", since figmcp now works in both directions." },
    ],
  },
  {
    version: "1.5.0",
    notes: [
      { type: "new", text: "verify_code renders Flutter code with flutter test and compares it with Figma's render, inside your own project when you name the widget's file." },
      { type: "new", text: "search_design_system lists the components, styles and variables of the open file, so designs reuse them." },
      { type: "new", text: "place_image puts local images and SVGs into the open file." },
      { type: "new", text: "Flutter: projects using flutter_screenutil get .w, .h, .r and .sp lengths." },
      { type: "new", text: "Flutter: Figma text styles become named AppTextStyles." },
      { type: "improved", text: "Flutter: inner shadows and blend modes are drawn." },
      { type: "improved", text: "Faster reads: images the server already has, and images of hidden layers, are not sent again; large nodes stop reading early." },
      { type: "fixed", text: "A malformed request or plugin message no longer stops the server; requests must come from this machine." },
      { type: "fixed", text: "save_design_export no longer replaces JSON files that are not design exports." },
      { type: "fixed", text: "Flutter: text no longer takes the letter spacing of the app's theme." },
      { type: "improved", text: "A link to the website in the plugin panel." },
    ],
  },
  {
    version: "1.4.2",
    notes: [{ type: "improved", text: "Listed in the official MCP Registry as io.github.irshadio/figmcp." }],
  },
  {
    version: "1.4.1",
    notes: [
      { type: "improved", text: "New name: figmcp. The plugin shows as figmcp in Figma; the npm package and setup command stay the same." },
    ],
  },
  {
    version: "1.4.0",
    notes: [
      { type: "new", text: "Design in Figma: use_figma runs Figma plugin API scripts to create and edit frames in the open file, one undo step per script." },
      { type: "improved", text: "Redesigned plugin panel with a status card, live indicator and footer links." },
      { type: "improved", text: "The plugin is now called Figma Local MCP." },
      { type: "improved", text: "Designs can load images from the web." },
      { type: "improved", text: "The server reports its real version to MCP clients." },
    ],
  },
  {
    version: "1.3.3",
    notes: [
      { type: "fixed", text: "The plugin is shared as a development plugin again, imported from its manifest." },
    ],
  },
  {
    version: "1.3.0",
    notes: [
      { type: "improved", text: "Shorter README and a simpler first run." },
      { type: "improved", text: "Localhost is listed in the plugin's allowed domains." },
    ],
  },
  {
    version: "1.2.0",
    notes: [
      { type: "new", text: "First npm release: npx @irshad.io/figma-local-mcp setup registers the server and installs the plugin in one command." },
      { type: "new", text: "Flutter output: widgets for Flutter projects, with assets saved into the folders pubspec.yaml declares." },
      { type: "new", text: "Live plugin bridge over localhost, offline snapshots and Code Connect mappings." },
      { type: "improved", text: "Faster reads: exports run together and hidden layers are skipped." },
      { type: "fixed", text: "Text line boxes with several runs, hugging text widths and SVG render bounds." },
    ],
  },
];
