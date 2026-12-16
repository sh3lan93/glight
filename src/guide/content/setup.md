# Guide: setup

You are configuring a mobile-QA workspace by **analyzing this project**. **This guide is the project analysis** — you inspect the codebase, infer each fact, confirm anything uncertain with the user, and PERSIST every finding with `glight config set <key> <value>`. Read each value back with `glight config get <key>` to confirm it landed.

## Before you start: run `glight setup` first

Run `glight setup` first, from the project root (the folder `glight init` ran in). It is idempotent: it creates the `.glight/` tree (scenarios, screenshots, results) and a starter `config.json` when they are missing, and when they exist (from `glight init` or an earlier run) it keeps them and every config value as they are, only bringing an old `.glight/.gitignore` up to date. Running it again is harmless either way. Read its envelope before going on: if it fails, or if it succeeds with any `hint` (for example that the new workspace shadows one in a parent folder, which means you are not in the project root), stop and show the user the `error` or `hint`.

## This pass is optional

No scenario needs this pass first: generate asks for the app ID itself when the config has none. Run this pass when the team wants the whole config filled in up front: on top of generate's own app-ID step it adds the project name, the framework, the build environments, the protected directories, the architecture, how loading appears, the business domain and the business-critical paths.

The configuration is **portable**: one config and the scenarios it drives run unchanged across both supported mobile platforms. You are doing LLM analysis work, not running a fixed script — read real project files, reason about what you find, and only ask the user when a value genuinely cannot be inferred.

## How to persist a finding

Every analysis result is stored in the workspace config:

```
glight config set <key> <value>
```

For list-valued keys (`environments`, `protected_directories`, `business_critical_paths`), pass a comma-separated value — it is stored as a JSON list. A JSON array is accepted too. Run `glight schema config` to see the declared type of any key. Confirm uncertain values with the user before persisting; when a value truly cannot be inferred, ask the user directly and persist their answer.

## Prebuilt app only (no source)

If the project has only a built app artifact and no source, the file-reading steps below have nothing to read. Learn the app from the device instead:

1. Ask the user for the app identifier and persist it as section 2 describes.
2. Install and launch the app: `glight install <path>`, then `glight launch <appId>`.
3. Move through its main screens and read each with `glight elements` to infer the business domain, the business-critical paths and how loading appears. Confirm each with the user before persisting it.
4. There is no source to protect, so persist an empty list: `glight config set protected_directories "[]"`.

Ask the user for anything nothing on the device proves (the framework, build system, architecture), and leave a value unset when neither the app nor the user can supply it.

## 1. Detect the framework

Inspect the project files to determine the framework the app is built with. First honor any `.gitignore` patterns, then run these checks in order and stop at the first match:

- **Flutter** (`flutter`) — `pubspec.yaml` at the root with `flutter` in `dependencies`/`environment`.
- **React Native** (`react-native`) — `package.json` with `react-native` in `dependencies`/`devDependencies`.
- **Compose Multiplatform** (`compose-multiplatform`) — the `org.jetbrains.compose` plugin, or a `composeApp/` `commonMain/` source set with `@Composable` functions. Check this before Kotlin Multiplatform: every Compose Multiplatform project is also a Kotlin Multiplatform one.
- **Kotlin Multiplatform** (`kotlin-multiplatform`) — `build.gradle.kts`/`build.gradle` declaring the `kotlin("multiplatform")` plugin, or a `shared/` module with `commonMain/` source sets.
- **Native** (`native`) — a Gradle app module whose build file applies an application plugin and has a `defaultConfig` block, or an `*.xcodeproj` / `*.xcworkspace` with Swift/Objective-C sources and an `Info.plist`. A native Gradle app and a native Xcode app both use `native`.

If none match, ask the user which framework the app uses. Confirm the detected framework with the user, then persist it:

```
glight config set framework <value>
```

The value is a free string: the five above are the suggested values, and a framework not on the list is persisted as the user names it.

## 2. Project basics

- **Project name** — from `settings.gradle*` `rootProject.name`, `pubspec.yaml` `name`, `package.json` `name`, the `*.xcodeproj` name, or the directory basename. Confirm with the user, then persist: `glight config set project_name <name>`.
- **App identifiers** — read the application identifier(s) from the build files:
  - **Gradle app module** — the base `applicationId` in the app build file's `defaultConfig`, plus any flavor/buildType `applicationIdSuffix`. Persist: `glight config set android_package <id>`.
  - **Xcode target** — `PRODUCT_BUNDLE_IDENTIFIER` from the Xcode project (`project.pbxproj`/`*.xcconfig`) or `CFBundleIdentifier` in `Info.plist`. Persist: `glight config set ios_bundle_id <id>`.
  - **Cross-platform projects** — persist both `android_package` and `ios_bundle_id`.

  If you cannot infer an identifier, ask the user for it (e.g. `com.example.myapp`), then persist it. Confirm any inferred value with the user first.

## 3. Discover build environments and flavors

Scan the project's build configuration for named environments:

- **Gradle builds** — read the app/module build file; extract `productFlavors` (names + any `applicationIdSuffix`) and `buildTypes` (e.g. `debug`, `release`, `staging`). Compile the cross-product (e.g. `stagingDebug`, `productionRelease`).
- **Xcode builds** — list build schemes (`*.xcscheme`) and per-configuration `*.xcconfig` files; treat each configuration as an environment.
- **Flutter** — look for `--dart-define` patterns, flavor configs, and env files (`.env.staging`, `lib/flavors/`, `flutter_dotenv` / `envied`).
- **React Native** — look for `.env*` files, env-specific `package.json` scripts, and `react-native-config` / `react-native-dotenv`.

Deduplicate the result and confirm it with the user, then persist it (the comma-separated value is stored as a JSON list):

```
glight config set environments <env1,env2,...>
```

If none are found, ask the user whether the project has named environments. If it has none, leave `environments` unset.

## 4. Platform details, build system and architecture

- **Platform details** — the minimum and target OS versions the build files declare: `minSdk`/`targetSdk` in a Gradle build, the deployment target in an Xcode project. Format them as e.g. `"minSdk 24, targetSdk 34; deployment target 16"`. Persist: `glight config set platform_details "<details>"`.
- **Build system** — e.g. `"Gradle (AGP)"`, `"Xcode"`, `"Flutter CLI + Gradle + Xcode"`, or `"Metro + Gradle + Xcode"`. Persist: `glight config set build_system "<system>"`.
- **Architecture** — infer from directory and class naming (`viewmodel/` → MVVM; `repository/`+`usecase/`+`domain/`+`data/` → Clean Architecture; `bloc/`/`cubit/` → BLoC; `reducer/`/`store/` → Redux/MVI; `presenter/`/`interactor/` → MVP/VIPER). Combine findings (e.g. `"MVVM with Clean Architecture"`). If unclear, ask the user. Persist: `glight config set architecture "<pattern>"`.

## 5. Business knowledge

- **Business domain** — read `README.md`, app-store description, or the app display name to infer a one-sentence domain description. If you cannot tell, ask the user. Persist: `glight config set business_domain "<one sentence>"`.
- **Business-critical paths** — identify the most important user flows (onboarding, login, checkout, payment, search, profile, …) from navigation/route definitions, screen/page definitions, and feature structure. Confirm the list with the user. Persist a comma-separated value (stored as a list): `glight config set business_critical_paths "<onboarding, login, checkout>"`.

## 6. Loading indicators (semantic descriptions)

Capture how loading **appears** in the app, in plain English — not class names. The agent needs to recognize loading visually, independent of platform. Examples:

- `a centered spinner overlay during full-screen loads`
- `shimmer placeholders for cards on the home screen`
- `a small spinner inside the Login button while authenticating`

Ask the user to describe it if you cannot infer it from the UI. Persist the description verbatim: `glight config set loading_indicators "<plain-English description>"`.

## 7. Protected directories

List the source directories the QA tooling must NEVER modify (it operates on test artifacts, not source code). Auto-detect common source roots that exist in the project (e.g. `src/`, `lib/`, app/module source trees), confirm with the user, then persist a comma-separated value (stored as a list): `glight config set protected_directories "<src/, lib/>"`.

## 8. Device engine (check once a device is connected)

Leave `engine` at its default unless the element list is wrong. With a device connected and the app on a screen that has a text field or tabs, run `glight elements`. If it misses the label of a text field you can see, or lists content from a tab that is not showing — common with apps that draw their own UI — switch engines:

```
glight config set engine legacy
```

Follow the `hint` the command prints, then run `glight elements` again. If nothing improved, switch back with `glight config set engine mobilecli` and tell the user what is still wrong. On older device OS versions the legacy engine still hides inactive-tab content but may not recover text-field labels; if the tab content is fixed but a label stays missing there, keep `legacy` and tell the user the label gap is the device OS version. Switching either way clears any pinned device, because the engines may name the same device differently; re-select it with `glight devices` and `glight devices use <id>`.

## 9. Confirm the config

Read the persisted values back with `glight config get <key>` for each finding, and present a concise summary to the user. The workspace is now analyzed and configured: `glight guide generate` and `glight guide execute` will read these values to drive portable scenario authoring and execution. At execute time the semantic actions — `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, `clear_text` — resolve per platform automatically, so the scenarios need no per-platform steps.

## Operational Boundaries

### DO

- Run `glight setup` first, from the project root; it is idempotent. Stop and show the user any `hint` or `error` it returns.
- Inspect real project files before inferring any value.
- Persist every finding with `glight config set <key> <value>` and verify with `glight config get`.
- Ask the user directly for any value that cannot be inferred, and confirm uncertain inferences.
- Keep descriptive values (loading indicators, business knowledge) free of OS names.

### DON'T

- Modify app source code — this guide only reads it and writes the workspace config.
- Invent a value you cannot find evidence for — ask the user instead.
