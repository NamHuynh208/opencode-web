// From opencode packages/ui/src/components/file-icons/choose-icon-name.ts (MIT), types stripped.
// Which file-type icon a path gets (FileIcon in file-icon.tsx, and the docs code blocks on the
// website). Kept apart from FileIcon so a caller can map names without bundling the sprite.
                                       

                 
                                     
                                          
                                       
             
                  
                    
                        
   
 

const ICON_MAPS           = {
  fileNames: {
    // Documentation files
    "readme.md": "Readme",
    "changelog.md": "Changelog",
    "contributing.md": "Contributing",
    "conduct.md": "Conduct",
    license: "Certificate",
    authors: "Authors",
    credits: "Credits",
    install: "Installation",

    // Node.js files
    "package.json": "Nodejs",
    "package-lock.json": "Nodejs",
    "yarn.lock": "Yarn",
    "pnpm-lock.yaml": "Pnpm",
    "bun.lock": "Bun",
    "bun.lockb": "Bun",
    "bunfig.toml": "Bun",
    ".nvmrc": "Nodejs",
    ".node-version": "Nodejs",

    // Docker files
    dockerfile: "Docker",
    "docker-compose.yml": "Docker",
    "docker-compose.yaml": "Docker",
    ".dockerignore": "Docker",

    // Config files
    "jest.config.js": "Jest",
    "jest.config.ts": "Jest",
    "jest.config.mjs": "Jest",
    "vitest.config.js": "Vitest",
    "vitest.config.ts": "Vitest",
    "tailwind.config.js": "Tailwindcss",
    "tailwind.config.ts": "Tailwindcss",
    "turbo.json": "Turborepo",
    "tsconfig.json": "Tsconfig",
    "jsconfig.json": "Jsconfig",
    ".eslintrc": "Eslint",
    ".eslintrc.js": "Eslint",
    ".eslintrc.json": "Eslint",
    ".prettierrc": "Prettier",
    ".prettierrc.js": "Prettier",
    ".prettierrc.json": "Prettier",
    "vite.config.js": "Vite",
    "vite.config.ts": "Vite",
    "webpack.config.js": "Webpack",
    "rollup.config.js": "Rollup",
    "astro.config.mjs": "AstroConfig",
    "astro.config.js": "AstroConfig",
    "next.config.js": "Next",
    "next.config.mjs": "Next",
    "nuxt.config.js": "Nuxt",
    "nuxt.config.ts": "Nuxt",
    "svelte.config.js": "Svelte",
    "gatsby-config.js": "Gatsby",
    "remix.config.js": "Remix",
    "prisma.schema": "Prisma",
    ".gitignore": "Git",
    ".gitattributes": "Git",
    makefile: "Makefile",
    cmake: "Cmake",
    "cargo.toml": "Rust",
    "go.mod": "GoMod",
    "go.sum": "GoMod",
    "requirements.txt": "Python",
    "pyproject.toml": "Python",
    pipfile: "Python",
    "poetry.lock": "Poetry",
    gemfile: "Gemfile",
    rakefile: "Ruby",
    "composer.json": "Php",
    "build.gradle": "Gradle",
    "pom.xml": "Maven",
    "deno.json": "Deno",
    "deno.jsonc": "Deno",
    "vercel.json": "Vercel",
    "netlify.toml": "Netlify",
    ".env": "Tune",
    ".env.local": "Tune",
    ".env.development": "Tune",
    ".env.production": "Tune",
    ".env.example": "Tune",
    ".editorconfig": "Editorconfig",
    "robots.txt": "Robots",
    "favicon.ico": "Favicon",
    browserlist: "Browserlist",
    ".babelrc": "Babel",
    "babel.config.js": "Babel",
    "gulpfile.js": "Gulp",
    "gruntfile.js": "Grunt",
    "capacitor.config.json": "Capacitor",
    "ionic.config.json": "Ionic",
    "angular.json": "Angular",
    ".storybook": "Storybook",
    "storybook.config.js": "Storybook",
    "cypress.config.js": "Cypress",
    "playwright.config.js": "Playwright",
    "puppeteer.config.js": "Puppeteer",
    "wrangler.toml": "Wrangler",
    "firebase.json": "Firebase",
    supabase: "Supabase",
    terraform: "Terraform",
    kubernetes: "Kubernetes",
    ".gitpod.yml": "Gitpod",
    ".devcontainer": "Vscode",
    "travis.yml": "Travis",
    "appveyor.yml": "Appveyor",
    ".circleci": "Circleci",
    "renovate.json": "Renovate",
    "dependabot.yml": "Dependabot",
    "lerna.json": "Lerna",
    "nx.json": "Nx",
  },
  fileExtensions: {
    // Test files
    "spec.ts": "TestTs",
    "test.ts": "TestTs",
    "spec.tsx": "TestJsx",
    "test.tsx": "TestJsx",
    "spec.js": "TestJs",
    "test.js": "TestJs",
    "spec.jsx": "TestJsx",
    "test.jsx": "TestJsx",

    // JavaScript/TypeScript
    "js.map": "JavascriptMap",
    "d.ts": "TypescriptDef",
    ts: "Typescript",
    tsx: "React_ts",
    js: "Javascript",
    jsx: "React",
    mjs: "Javascript",
    cjs: "Javascript",

    // Web languages
    html: "Html",
    htm: "Html",
    css: "Css",
    scss: "Sass",
    sass: "Sass",
    less: "Less",
    styl: "Stylus",

    // Data formats
    json: "Json",
    jsonc: "Json",
    xml: "Xml",
    yml: "Yaml",
    yaml: "Yaml",
    toml: "Toml",
    hjson: "Hjson",

    // Documentation
    md: "Markdown",
    mdx: "Mdx",
    tex: "Tex",

    // Programming languages
    py: "Python",
    pyx: "Python",
    pyw: "Python",
    rs: "Rust",
    go: "Go",
    java: "Java",
    kt: "Kotlin",
    scala: "Scala",
    php: "Php",
    rb: "Ruby",
    cs: "Csharp",
    vb: "Visualstudio",
    cpp: "Cpp",
    cc: "Cpp",
    cxx: "Cpp",
    c: "C",
    h: "H",
    hpp: "Hpp",
    swift: "Swift",
    m: "ObjectiveC",
    mm: "ObjectiveCpp",
    dart: "Dart",
    lua: "Lua",
    pl: "Perl",
    r: "R",
    jl: "Julia",
    hs: "Haskell",
    elm: "Elm",
    ml: "Ocaml",
    clj: "Clojure",
    cljs: "Clojure",
    erl: "Erlang",
    ex: "Elixir",
    exs: "Elixir",
    nim: "Nim",
    zig: "Zig",
    v: "Vlang",
    odin: "Odin",
    gleam: "Gleam",
    grain: "Grain",
    roc: "Rocket",
    fs: "Fsharp",

    // Shell scripts
    sh: "Console",
    bash: "Console",
    zsh: "Console",
    fish: "Console",
    ps1: "Powershell",

    // Config/build files
    cfg: "Settings",
    ini: "Settings",
    conf: "Settings",
    properties: "Settings",

    // Media files
    svg: "Svg",
    png: "Image",
    jpg: "Image",
    jpeg: "Image",
    gif: "Image",
    webp: "Image",
    bmp: "Image",
    ico: "Favicon",
    mp4: "Video",
    mov: "Video",
    avi: "Video",
    webm: "Video",
    mp3: "Audio",
    wav: "Audio",
    flac: "Audio",

    // Archive files
    zip: "Zip",
    tar: "Zip",
    gz: "Zip",
    rar: "Zip",
    "7z": "Zip",

    // Document files
    pdf: "Pdf",
    doc: "Word",
    docx: "Word",
    ppt: "Powerpoint",
    pptx: "Powerpoint",
    xls: "Document",
    xlsx: "Document",

    // Database files
    sql: "Database",
    db: "Database",
    sqlite: "Database",

    // Other
    env: "Tune",
    log: "Log",
    lock: "Lock",
    key: "Key",
    pem: "Certificate",
    crt: "Certificate",
    proto: "Proto",
    graphql: "Graphql",
    gql: "Graphql",
    wasm: "Webassembly",
    dockerfile: "Docker",
  },
  folderNames: {
    // Source code
    src: "FolderSrc",
    source: "FolderSrc",
    lib: "FolderLib",
    libs: "FolderLib",

    // Testing
    test: "FolderTest",
    tests: "FolderTest",
    testing: "FolderTest",
    spec: "FolderTest",
    specs: "FolderTest",
    __tests__: "FolderTest",
    e2e: "FolderTest",
    integration: "FolderTest",
    unit: "FolderTest",
    cypress: "FolderCypress",

    // Dependencies
    node_modules: "FolderNode",
    vendor: "FolderPackages",
    packages: "FolderPackages",
    deps: "FolderPackages",

    // Build/dist
    build: "FolderBuildkite",
    dist: "FolderDist",
    out: "FolderDist",
    output: "FolderDist",
    target: "FolderTarget",

    // Configuration
    config: "FolderConfig",
    configs: "FolderConfig",
    configuration: "FolderConfig",
    settings: "FolderConfig",
    env: "FolderEnvironment",
    environments: "FolderEnvironment",

    // Docker
    docker: "FolderDocker",
    dockerfiles: "FolderDocker",
    containers: "FolderDocker",

    // Documentation
    docs: "FolderDocs",
    doc: "FolderDocs",
    documentation: "FolderDocs",
    readme: "FolderDocs",

    // Public/assets
    public: "FolderPublic",
    static: "FolderPublic",
    assets: "FolderImages",
    images: "FolderImages",
    img: "FolderImages",
    icons: "FolderImages",
    media: "FolderImages",
    fonts: "FolderFont",
    styles: "FolderCss",
    stylesheets: "FolderCss",
    css: "FolderCss",
    sass: "FolderSass",
    scss: "FolderSass",
    less: "FolderLess",

    // Scripts
    scripts: "FolderScripts",
    script: "FolderScripts",
    tools: "FolderTools",
    utils: "FolderUtils",
    utilities: "FolderUtils",
    helpers: "FolderHelper",

    // Framework specific
    components: "FolderComponents",
    component: "FolderComponents",
    views: "FolderViews",
    view: "FolderViews",
    layouts: "FolderLayout",
    layout: "FolderLayout",
    templates: "FolderTemplate",
    template: "FolderTemplate",
    hooks: "FolderHook",
    hook: "FolderHook",
    store: "FolderStore",
    stores: "FolderStore",
    state: "FolderNgrxStore",
    reducers: "FolderReduxReducer",
    reducer: "FolderReduxReducer",
    services: "FolderApi",
    service: "FolderApi",
    api: "FolderApi",
    apis: "FolderApi",
    routes: "FolderRoutes",
    route: "FolderRoutes",
    routing: "FolderRoutes",
    middleware: "FolderMiddleware",
    middlewares: "FolderMiddleware",
    controllers: "FolderController",
    controller: "FolderController",
    models: "FolderDatabase",
    model: "FolderDatabase",
    schemas: "FolderDatabase",
    schema: "FolderDatabase",
    migrations: "FolderDatabase",
    migration: "FolderDatabase",
    seeders: "FolderSeeders",
    seeder: "FolderSeeders",

    // TypeScript
    types: "FolderTypescript",
    typing: "FolderTypescript",
    typings: "FolderTypescript",
    "@types": "FolderTypescript",
    interfaces: "FolderInterface",
    interface: "FolderInterface",

    // Mobile
    android: "FolderAndroid",
    ios: "FolderIos",
    mobile: "FolderMobile",
    flutter: "FolderFlutter",

    // Infrastructure
    kubernetes: "FolderKubernetes",
    k8s: "FolderKubernetes",
    terraform: "FolderTerraform",
    aws: "FolderAws",
    azure: "FolderAzurePipelines",
    firebase: "FolderFirebase",
    supabase: "FolderSupabase",
    vercel: "FolderVercel",
    netlify: "FolderNetlify",

    // CI/CD
    ".github": "FolderGithub",
    ".gitlab": "FolderGitlab",
    ".circleci": "FolderCircleci",
    ci: "FolderCi",
    ".ci": "FolderCi",
    workflows: "FolderGhWorkflows",

    // Git
    ".git": "FolderGit",

    // Development tools
    ".vscode": "FolderVscode",
    ".idea": "FolderIntellij",
    ".cursor": "FolderCursor",
    ".devcontainer": "FolderContainer",
    ".storybook": "FolderStorybook",

    // Localization
    i18n: "FolderI18n",
    locales: "FolderI18n",
    locale: "FolderI18n",
    lang: "FolderI18n",
    languages: "FolderI18n",

    // Other common patterns
    temp: "FolderTemp",
    tmp: "FolderTemp",
    logs: "FolderLog",
    log: "FolderLog",
    backup: "FolderBackup",
    backups: "FolderBackup",
    examples: "FolderExamples",
    example: "FolderExamples",
    demo: "FolderExamples",
    demos: "FolderExamples",
    samples: "FolderExamples",
    sample: "FolderExamples",
    fixtures: "FolderTest",
    mocks: "FolderMock",
    mock: "FolderMock",
    data: "FolderDatabase",
    database: "FolderDatabase",
    db: "FolderDatabase",
    sql: "FolderDatabase",
    prisma: "FolderPrisma",
    drizzle: "FolderDrizzle",

    // Security
    security: "FolderSecure",
    auth: "FolderSecure",
    authentication: "FolderSecure",
    authorization: "FolderSecure",
    keys: "FolderKeys",
    certs: "FolderKeys",
    certificates: "FolderKeys",

    // Content
    content: "FolderContent",
    posts: "FolderContent",
    articles: "FolderContent",
    blog: "FolderContent",

    // Functions
    functions: "FolderFunctions",
    function: "FolderFunctions",
    lambda: "FolderFunctions",
    lambdas: "FolderFunctions",
    serverless: "FolderServerless",

    // Jobs/tasks
    jobs: "FolderJob",
    job: "FolderJob",
    tasks: "FolderTasks",
    task: "FolderTasks",
    cron: "FolderTasks",
    queue: "FolderQueue",
    queues: "FolderQueue",

    // Desktop platforms
    desktop: "FolderDesktop",
    windows: "FolderWindows",
    macos: "FolderMacos",
    linux: "FolderLinux",
  },
  defaults: {
    file: "Document",
    folder: "Folder",
    folderOpen: "FolderOpen",
  },
}

const toOpenVariant = (icon          )           => {
  if (!icon.startsWith("Folder")) return icon

  if (icon.endsWith("_light")) {
    // SAFETY: the icon generator writes an `Open` variant for every folder icon, light ones included.
    return icon.replace("_light", "Open_light")            
  }

  if (!icon.endsWith("Open")) {
    // SAFETY: the icon generator writes an `Open` variant for every folder icon.
    return (icon + "Open")            
  }

  return icon
}

const basenameOf = (p        ) => p.split("\\").join("/").split("/").filter(Boolean).pop() ?? ""

const folderNameVariants = (name        ) => {
  const n = name.toLowerCase()

  return [n, `.${n}`, `_${n}`, `__${n}__`]
}

const dottedSuffixesDesc = (name        ) => {
  const n = name.toLowerCase()
  const idxs           = []

  for (let i = 0; i < n.length; i++) if (n[i] === ".") idxs.push(i)
  const out = new Set        ()
  out.add(n) // allow exact whole-name "extensions" like "dockerfile"

  for (const i of idxs) if (i + 1 < n.length) out.add(n.slice(i + 1))

  return Array.from(out).sort((a, b) => b.length - a.length) // longest first
}

export function chooseIconName(path        , type                      , expanded         )           {
  const base = basenameOf(path)
  const baseLower = base.toLowerCase()

  if (type === "directory") {
    for (const cand of folderNameVariants(baseLower)) {
      const icon = ICON_MAPS.folderNames[cand]

      if (icon) return expanded ? toOpenVariant(icon) : icon
    }

    return expanded ? ICON_MAPS.defaults.folderOpen : ICON_MAPS.defaults.folder
  }

  const byName = ICON_MAPS.fileNames[baseLower]

  if (byName) return byName

  for (const ext of dottedSuffixesDesc(baseLower)) {
    const icon = ICON_MAPS.fileExtensions[ext]

    if (icon) return icon
  }

  return ICON_MAPS.defaults.file
}

// Icon name -> file in /oc/file-types/
export const ICON_FILES = {"3d":"3d","Abap":"abap","Abc":"abc","Actionscript":"actionscript","Ada":"ada","AdobeIllustrator":"adobe-illustrator","AdobeIllustrator_light":"adobe-illustrator_light","AdobePhotoshop":"adobe-photoshop","AdobePhotoshop_light":"adobe-photoshop_light","AdobeSwc":"adobe-swc","Adonis":"adonis","Advpl":"advpl","Amplify":"amplify","Android":"android","Angular":"angular","Antlr":"antlr","Apiblueprint":"apiblueprint","Apollo":"apollo","Applescript":"applescript","AppsScript":"apps-script","Appveyor":"appveyor","Architecture":"architecture","Arduino":"arduino","Asciidoc":"asciidoc","Assembly":"assembly","AstroConfig":"astro-config","Astro":"astro","Astyle":"astyle","Audio":"audio","Aurelia":"aurelia","Authors":"authors","Auto":"auto","Autohotkey":"autohotkey","Autoit":"autoit","Auto_light":"auto_light","AzurePipelines":"azure-pipelines","Azure":"azure","Babel":"babel","Ballerina":"ballerina","Bazel":"bazel","Bbx":"bbx","Beancount":"beancount","BenchJs":"bench-js","BenchJsx":"bench-jsx","BenchTs":"bench-ts","Bibliography":"bibliography","BibtexStyle":"bibtex-style","Bicep":"bicep","Biome":"biome","Bitbucket":"bitbucket","Bithound":"bithound","Blender":"blender","Blink":"blink","Blink_light":"blink_light","Blitz":"blitz","Bower":"bower","Brainfuck":"brainfuck","Browserlist":"browserlist","Browserlist_light":"browserlist_light","Bruno":"bruno","Buck":"buck","Bucklescript":"bucklescript","Buildkite":"buildkite","Bun":"bun","Bun_light":"bun_light","C":"c","C3":"c3","Cabal":"cabal","Caddy":"caddy","Cadence":"cadence","Cairo":"cairo","Cake":"cake","Capacitor":"capacitor","Capnp":"capnp","Cbx":"cbx","Cds":"cds","Certificate":"certificate","Changelog":"changelog","Chess":"chess","Chess_light":"chess_light","Chrome":"chrome","Circleci":"circleci","Circleci_light":"circleci_light","Citation":"citation","Clangd":"clangd","Claude":"claude","Cline":"cline","Clojure":"clojure","Cloudfoundry":"cloudfoundry","Cmake":"cmake","Coala":"coala","Cobol":"cobol","Coconut":"coconut","CodeClimate":"code-climate","CodeClimate_light":"code-climate_light","Codecov":"codecov","Codeowners":"codeowners","CoderabbitAi":"coderabbit-ai","Coffee":"coffee","Coldfusion":"coldfusion","Coloredpetrinets":"coloredpetrinets","Command":"command","Commitizen":"commitizen","Commitlint":"commitlint","Concourse":"concourse","Conduct":"conduct","Console":"console","Contentlayer":"contentlayer","Context":"context","Contributing":"contributing","Controller":"controller","Copilot":"copilot","Copilot_light":"copilot_light","Cpp":"cpp","Craco":"craco","Credits":"credits","Crystal":"crystal","Crystal_light":"crystal_light","Csharp":"csharp","CssMap":"css-map","Css":"css","Cucumber":"cucumber","Cuda":"cuda","Cursor":"cursor","Cursor_light":"cursor_light","Cypress":"cypress","D":"d","Dart":"dart","Dart_generated":"dart_generated","Database":"database","Deepsource":"deepsource","Denizenscript":"denizenscript","Deno":"deno","Deno_light":"deno_light","Dependabot":"dependabot","DependenciesUpdate":"dependencies-update","Dhall":"dhall","Diff":"diff","Dinophp":"dinophp","Disc":"disc","Django":"django","Dll":"dll","Docker":"docker","DoctexInstaller":"doctex-installer","Document":"document","Dotjs":"dotjs","Drawio":"drawio","Drizzle":"drizzle","Drone":"drone","Drone_light":"drone_light","Duc":"duc","Dune":"dune","Edge":"edge","Editorconfig":"editorconfig","Ejs":"ejs","Elixir":"elixir","Elm":"elm","Email":"email","Ember":"ember","Epub":"epub","Erlang":"erlang","Esbuild":"esbuild","Eslint":"eslint","Excalidraw":"excalidraw","Exe":"exe","Fastlane":"fastlane","Favicon":"favicon","Figma":"figma","Firebase":"firebase","Flash":"flash","Flow":"flow","FolderAdminOpen":"folder-admin-open","FolderAdmin":"folder-admin","FolderAndroidOpen":"folder-android-open","FolderAndroid":"folder-android","FolderAngularOpen":"folder-angular-open","FolderAngular":"folder-angular","FolderAnimationOpen":"folder-animation-open","FolderAnimation":"folder-animation","FolderAnsibleOpen":"folder-ansible-open","FolderAnsible":"folder-ansible","FolderApiOpen":"folder-api-open","FolderApi":"folder-api","FolderApolloOpen":"folder-apollo-open","FolderApollo":"folder-apollo","FolderAppOpen":"folder-app-open","FolderApp":"folder-app","FolderArchiveOpen":"folder-archive-open","FolderArchive":"folder-archive","FolderAstroOpen":"folder-astro-open","FolderAstro":"folder-astro","FolderAtomOpen":"folder-atom-open","FolderAtom":"folder-atom","FolderAttachmentOpen":"folder-attachment-open","FolderAttachment":"folder-attachment","FolderAudioOpen":"folder-audio-open","FolderAudio":"folder-audio","FolderAureliaOpen":"folder-aurelia-open","FolderAurelia":"folder-aurelia","FolderAwsOpen":"folder-aws-open","FolderAws":"folder-aws","FolderAzurePipelinesOpen":"folder-azure-pipelines-open","FolderAzurePipelines":"folder-azure-pipelines","FolderBackupOpen":"folder-backup-open","FolderBackup":"folder-backup","FolderBaseOpen":"folder-base-open","FolderBase":"folder-base","FolderBatchOpen":"folder-batch-open","FolderBatch":"folder-batch","FolderBenchmarkOpen":"folder-benchmark-open","FolderBenchmark":"folder-benchmark","FolderBibliographyOpen":"folder-bibliography-open","FolderBibliography":"folder-bibliography","FolderBicepOpen":"folder-bicep-open","FolderBicep":"folder-bicep","FolderBlenderOpen":"folder-blender-open","FolderBlender":"folder-blender","FolderBlocOpen":"folder-bloc-open","FolderBloc":"folder-bloc","FolderBowerOpen":"folder-bower-open","FolderBower":"folder-bower","FolderBuildkiteOpen":"folder-buildkite-open","FolderBuildkite":"folder-buildkite","FolderCartOpen":"folder-cart-open","FolderCart":"folder-cart","FolderChangesetsOpen":"folder-changesets-open","FolderChangesets":"folder-changesets","FolderCiOpen":"folder-ci-open","FolderCi":"folder-ci","FolderCircleciOpen":"folder-circleci-open","FolderCircleci":"folder-circleci","FolderClassOpen":"folder-class-open","FolderClass":"folder-class","FolderClaudeOpen":"folder-claude-open","FolderClaude":"folder-claude","FolderClientOpen":"folder-client-open","FolderClient":"folder-client","FolderClineOpen":"folder-cline-open","FolderCline":"folder-cline","FolderCloudFunctionsOpen":"folder-cloud-functions-open","FolderCloudFunctions":"folder-cloud-functions","FolderCloudflareOpen":"folder-cloudflare-open","FolderCloudflare":"folder-cloudflare","FolderClusterOpen":"folder-cluster-open","FolderCluster":"folder-cluster","FolderCobolOpen":"folder-cobol-open","FolderCobol":"folder-cobol","FolderCommandOpen":"folder-command-open","FolderCommand":"folder-command","FolderComponentsOpen":"folder-components-open","FolderComponents":"folder-components","FolderConfigOpen":"folder-config-open","FolderConfig":"folder-config","FolderConnectionOpen":"folder-connection-open","FolderConnection":"folder-connection","FolderConsoleOpen":"folder-console-open","FolderConsole":"folder-console","FolderConstantOpen":"folder-constant-open","FolderConstant":"folder-constant","FolderContainerOpen":"folder-container-open","FolderContainer":"folder-container","FolderContentOpen":"folder-content-open","FolderContent":"folder-content","FolderContextOpen":"folder-context-open","FolderContext":"folder-context","FolderContractOpen":"folder-contract-open","FolderContract":"folder-contract","FolderControllerOpen":"folder-controller-open","FolderController":"folder-controller","FolderCoreOpen":"folder-core-open","FolderCore":"folder-core","FolderCoverageOpen":"folder-coverage-open","FolderCoverage":"folder-coverage","FolderCssOpen":"folder-css-open","FolderCss":"folder-css","FolderCursorOpen":"folder-cursor-open","FolderCursorOpen_light":"folder-cursor-open_light","FolderCursor":"folder-cursor","FolderCursor_light":"folder-cursor_light","FolderCustomOpen":"folder-custom-open","FolderCustom":"folder-custom","FolderCypressOpen":"folder-cypress-open","FolderCypress":"folder-cypress","FolderDartOpen":"folder-dart-open","FolderDart":"folder-dart","FolderDatabaseOpen":"folder-database-open","FolderDatabase":"folder-database","FolderDebugOpen":"folder-debug-open","FolderDebug":"folder-debug","FolderDecoratorsOpen":"folder-decorators-open","FolderDecorators":"folder-decorators","FolderDeltaOpen":"folder-delta-open","FolderDelta":"folder-delta","FolderDesktopOpen":"folder-desktop-open","FolderDesktop":"folder-desktop","FolderDirectiveOpen":"folder-directive-open","FolderDirective":"folder-directive","FolderDistOpen":"folder-dist-open","FolderDist":"folder-dist","FolderDockerOpen":"folder-docker-open","FolderDocker":"folder-docker","FolderDocsOpen":"folder-docs-open","FolderDocs":"folder-docs","FolderDownloadOpen":"folder-download-open","FolderDownload":"folder-download","FolderDrizzleOpen":"folder-drizzle-open","FolderDrizzle":"folder-drizzle","FolderDumpOpen":"folder-dump-open","FolderDump":"folder-dump","FolderElementOpen":"folder-element-open","FolderElement":"folder-element","FolderEnumOpen":"folder-enum-open","FolderEnum":"folder-enum","FolderEnvironmentOpen":"folder-environment-open","FolderEnvironment":"folder-environment","FolderErrorOpen":"folder-error-open","FolderError":"folder-error","FolderEventOpen":"folder-event-open","FolderEvent":"folder-event","FolderExamplesOpen":"folder-examples-open","FolderExamples":"folder-examples","FolderExpoOpen":"folder-expo-open","FolderExpo":"folder-expo","FolderExportOpen":"folder-export-open","FolderExport":"folder-export","FolderFastlaneOpen":"folder-fastlane-open","FolderFastlane":"folder-fastlane","FolderFaviconOpen":"folder-favicon-open","FolderFavicon":"folder-favicon","FolderFirebaseOpen":"folder-firebase-open","FolderFirebase":"folder-firebase","FolderFirestoreOpen":"folder-firestore-open","FolderFirestore":"folder-firestore","FolderFlowOpen":"folder-flow-open","FolderFlow":"folder-flow","FolderFlutterOpen":"folder-flutter-open","FolderFlutter":"folder-flutter","FolderFontOpen":"folder-font-open","FolderFont":"folder-font","FolderForgejoOpen":"folder-forgejo-open","FolderForgejo":"folder-forgejo","FolderFunctionsOpen":"folder-functions-open","FolderFunctions":"folder-functions","FolderGamemakerOpen":"folder-gamemaker-open","FolderGamemaker":"folder-gamemaker","FolderGeneratorOpen":"folder-generator-open","FolderGenerator":"folder-generator","FolderGhWorkflowsOpen":"folder-gh-workflows-open","FolderGhWorkflows":"folder-gh-workflows","FolderGitOpen":"folder-git-open","FolderGit":"folder-git","FolderGiteaOpen":"folder-gitea-open","FolderGitea":"folder-gitea","FolderGithubOpen":"folder-github-open","FolderGithub":"folder-github","FolderGitlabOpen":"folder-gitlab-open","FolderGitlab":"folder-gitlab","FolderGlobalOpen":"folder-global-open","FolderGlobal":"folder-global","FolderGodotOpen":"folder-godot-open","FolderGodot":"folder-godot","FolderGradleOpen":"folder-gradle-open","FolderGradle":"folder-gradle","FolderGraphqlOpen":"folder-graphql-open","FolderGraphql":"folder-graphql","FolderGuardOpen":"folder-guard-open","FolderGuard":"folder-guard","FolderGulpOpen":"folder-gulp-open","FolderGulp":"folder-gulp","FolderHelmOpen":"folder-helm-open","FolderHelm":"folder-helm","FolderHelperOpen":"folder-helper-open","FolderHelper":"folder-helper","FolderHomeOpen":"folder-home-open","FolderHome":"folder-home","FolderHookOpen":"folder-hook-open","FolderHook":"folder-hook","FolderHuskyOpen":"folder-husky-open","FolderHusky":"folder-husky","FolderI18nOpen":"folder-i18n-open","FolderI18n":"folder-i18n","FolderImagesOpen":"folder-images-open","FolderImages":"folder-images","FolderImportOpen":"folder-import-open","FolderImport":"folder-import","FolderIncludeOpen":"folder-include-open","FolderInclude":"folder-include","FolderIntellijOpen":"folder-intellij-open","FolderIntellijOpen_light":"folder-intellij-open_light","FolderIntellij":"folder-intellij","FolderIntellij_light":"folder-intellij_light","FolderInterceptorOpen":"folder-interceptor-open","FolderInterceptor":"folder-interceptor","FolderInterfaceOpen":"folder-interface-open","FolderInterface":"folder-interface","FolderIosOpen":"folder-ios-open","FolderIos":"folder-ios","FolderJavaOpen":"folder-java-open","FolderJava":"folder-java","FolderJavascriptOpen":"folder-javascript-open","FolderJavascript":"folder-javascript","FolderJinjaOpen":"folder-jinja-open","FolderJinjaOpen_light":"folder-jinja-open_light","FolderJinja":"folder-jinja","FolderJinja_light":"folder-jinja_light","FolderJobOpen":"folder-job-open","FolderJob":"folder-job","FolderJsonOpen":"folder-json-open","FolderJson":"folder-json","FolderJupyterOpen":"folder-jupyter-open","FolderJupyter":"folder-jupyter","FolderKeysOpen":"folder-keys-open","FolderKeys":"folder-keys","FolderKubernetesOpen":"folder-kubernetes-open","FolderKubernetes":"folder-kubernetes","FolderKustoOpen":"folder-kusto-open","FolderKusto":"folder-kusto","FolderLayoutOpen":"folder-layout-open","FolderLayout":"folder-layout","FolderLefthookOpen":"folder-lefthook-open","FolderLefthook":"folder-lefthook","FolderLessOpen":"folder-less-open","FolderLess":"folder-less","FolderLibOpen":"folder-lib-open","FolderLib":"folder-lib","FolderLinkOpen":"folder-link-open","FolderLink":"folder-link","FolderLinuxOpen":"folder-linux-open","FolderLinux":"folder-linux","FolderLiquibaseOpen":"folder-liquibase-open","FolderLiquibase":"folder-liquibase","FolderLogOpen":"folder-log-open","FolderLog":"folder-log","FolderLottieOpen":"folder-lottie-open","FolderLottie":"folder-lottie","FolderLuaOpen":"folder-lua-open","FolderLua":"folder-lua","FolderLuauOpen":"folder-luau-open","FolderLuau":"folder-luau","FolderMacosOpen":"folder-macos-open","FolderMacos":"folder-macos","FolderMailOpen":"folder-mail-open","FolderMail":"folder-mail","FolderMappingsOpen":"folder-mappings-open","FolderMappings":"folder-mappings","FolderMarkdownOpen":"folder-markdown-open","FolderMarkdown":"folder-markdown","FolderMercurialOpen":"folder-mercurial-open","FolderMercurial":"folder-mercurial","FolderMessagesOpen":"folder-messages-open","FolderMessages":"folder-messages","FolderMetaOpen":"folder-meta-open","FolderMeta":"folder-meta","FolderMiddlewareOpen":"folder-middleware-open","FolderMiddleware":"folder-middleware","FolderMjmlOpen":"folder-mjml-open","FolderMjml":"folder-mjml","FolderMobileOpen":"folder-mobile-open","FolderMobile":"folder-mobile","FolderMockOpen":"folder-mock-open","FolderMock":"folder-mock","FolderMojoOpen":"folder-mojo-open","FolderMojo":"folder-mojo","FolderMoleculeOpen":"folder-molecule-open","FolderMolecule":"folder-molecule","FolderMoonOpen":"folder-moon-open","FolderMoon":"folder-moon","FolderNetlifyOpen":"folder-netlify-open","FolderNetlify":"folder-netlify","FolderNextOpen":"folder-next-open","FolderNext":"folder-next","FolderNgrxStoreOpen":"folder-ngrx-store-open","FolderNgrxStore":"folder-ngrx-store","FolderNodeOpen":"folder-node-open","FolderNode":"folder-node","FolderNuxtOpen":"folder-nuxt-open","FolderNuxt":"folder-nuxt","FolderObsidianOpen":"folder-obsidian-open","FolderObsidian":"folder-obsidian","FolderOpen":"folder-open","FolderOrganismOpen":"folder-organism-open","FolderOrganism":"folder-organism","FolderOtherOpen":"folder-other-open","FolderOther":"folder-other","FolderPackagesOpen":"folder-packages-open","FolderPackages":"folder-packages","FolderPdfOpen":"folder-pdf-open","FolderPdf":"folder-pdf","FolderPdmOpen":"folder-pdm-open","FolderPdm":"folder-pdm","FolderPhpOpen":"folder-php-open","FolderPhp":"folder-php","FolderPhpmailerOpen":"folder-phpmailer-open","FolderPhpmailer":"folder-phpmailer","FolderPipeOpen":"folder-pipe-open","FolderPipe":"folder-pipe","FolderPlasticOpen":"folder-plastic-open","FolderPlastic":"folder-plastic","FolderPluginOpen":"folder-plugin-open","FolderPlugin":"folder-plugin","FolderPolicyOpen":"folder-policy-open","FolderPolicy":"folder-policy","FolderPowershellOpen":"folder-powershell-open","FolderPowershell":"folder-powershell","FolderPrismaOpen":"folder-prisma-open","FolderPrisma":"folder-prisma","FolderPrivateOpen":"folder-private-open","FolderPrivate":"folder-private","FolderProjectOpen":"folder-project-open","FolderProject":"folder-project","FolderPromptsOpen":"folder-prompts-open","FolderPrompts":"folder-prompts","FolderProtoOpen":"folder-proto-open","FolderProto":"folder-proto","FolderPublicOpen":"folder-public-open","FolderPublic":"folder-public","FolderPythonOpen":"folder-python-open","FolderPython":"folder-python","FolderPytorchOpen":"folder-pytorch-open","FolderPytorch":"folder-pytorch","FolderQuasarOpen":"folder-quasar-open","FolderQuasar":"folder-quasar","FolderQueueOpen":"folder-queue-open","FolderQueue":"folder-queue","FolderReactComponentsOpen":"folder-react-components-open","FolderReactComponents":"folder-react-components","FolderReduxReducerOpen":"folder-redux-reducer-open","FolderReduxReducer":"folder-redux-reducer","FolderRepositoryOpen":"folder-repository-open","FolderRepository":"folder-repository","FolderResolverOpen":"folder-resolver-open","FolderResolver":"folder-resolver","FolderResourceOpen":"folder-resource-open","FolderResource":"folder-resource","FolderReviewOpen":"folder-review-open","FolderReview":"folder-review","FolderRobotOpen":"folder-robot-open","FolderRobot":"folder-robot","FolderRoutesOpen":"folder-routes-open","FolderRoutes":"folder-routes","FolderRulesOpen":"folder-rules-open","FolderRules":"folder-rules","FolderRustOpen":"folder-rust-open","FolderRust":"folder-rust","FolderSandboxOpen":"folder-sandbox-open","FolderSandbox":"folder-sandbox","FolderSassOpen":"folder-sass-open","FolderSass":"folder-sass","FolderScalaOpen":"folder-scala-open","FolderScala":"folder-scala","FolderSconsOpen":"folder-scons-open","FolderScons":"folder-scons","FolderScriptsOpen":"folder-scripts-open","FolderScripts":"folder-scripts","FolderSecureOpen":"folder-secure-open","FolderSecure":"folder-secure","FolderSeedersOpen":"folder-seeders-open","FolderSeeders":"folder-seeders","FolderServerOpen":"folder-server-open","FolderServer":"folder-server","FolderServerlessOpen":"folder-serverless-open","FolderServerless":"folder-serverless","FolderShaderOpen":"folder-shader-open","FolderShader":"folder-shader","FolderSharedOpen":"folder-shared-open","FolderShared":"folder-shared","FolderSnapcraftOpen":"folder-snapcraft-open","FolderSnapcraft":"folder-snapcraft","FolderSnippetOpen":"folder-snippet-open","FolderSnippet":"folder-snippet","FolderSrcOpen":"folder-src-open","FolderSrcTauriOpen":"folder-src-tauri-open","FolderSrcTauri":"folder-src-tauri","FolderSrc":"folder-src","FolderStackOpen":"folder-stack-open","FolderStack":"folder-stack","FolderStencilOpen":"folder-stencil-open","FolderStencil":"folder-stencil","FolderStoreOpen":"folder-store-open","FolderStore":"folder-store","FolderStorybookOpen":"folder-storybook-open","FolderStorybook":"folder-storybook","FolderStylusOpen":"folder-stylus-open","FolderStylus":"folder-stylus","FolderSublimeOpen":"folder-sublime-open","FolderSublime":"folder-sublime","FolderSupabaseOpen":"folder-supabase-open","FolderSupabase":"folder-supabase","FolderSvelteOpen":"folder-svelte-open","FolderSvelte":"folder-svelte","FolderSvgOpen":"folder-svg-open","FolderSvg":"folder-svg","FolderSyntaxOpen":"folder-syntax-open","FolderSyntax":"folder-syntax","FolderTargetOpen":"folder-target-open","FolderTarget":"folder-target","FolderTaskfileOpen":"folder-taskfile-open","FolderTaskfile":"folder-taskfile","FolderTasksOpen":"folder-tasks-open","FolderTasks":"folder-tasks","FolderTelevisionOpen":"folder-television-open","FolderTelevision":"folder-television","FolderTempOpen":"folder-temp-open","FolderTemp":"folder-temp","FolderTemplateOpen":"folder-template-open","FolderTemplate":"folder-template","FolderTerraformOpen":"folder-terraform-open","FolderTerraform":"folder-terraform","FolderTestOpen":"folder-test-open","FolderTest":"folder-test","FolderThemeOpen":"folder-theme-open","FolderTheme":"folder-theme","FolderToolsOpen":"folder-tools-open","FolderTools":"folder-tools","FolderTrashOpen":"folder-trash-open","FolderTrash":"folder-trash","FolderTriggerOpen":"folder-trigger-open","FolderTrigger":"folder-trigger","FolderTurborepoOpen":"folder-turborepo-open","FolderTurborepo":"folder-turborepo","FolderTypescriptOpen":"folder-typescript-open","FolderTypescript":"folder-typescript","FolderUiOpen":"folder-ui-open","FolderUi":"folder-ui","FolderUnityOpen":"folder-unity-open","FolderUnity":"folder-unity","FolderUpdateOpen":"folder-update-open","FolderUpdate":"folder-update","FolderUploadOpen":"folder-upload-open","FolderUpload":"folder-upload","FolderUtilsOpen":"folder-utils-open","FolderUtils":"folder-utils","FolderVercelOpen":"folder-vercel-open","FolderVercel":"folder-vercel","FolderVerdaccioOpen":"folder-verdaccio-open","FolderVerdaccio":"folder-verdaccio","FolderVideoOpen":"folder-video-open","FolderVideo":"folder-video","FolderViewsOpen":"folder-views-open","FolderViews":"folder-views","FolderVmOpen":"folder-vm-open","FolderVm":"folder-vm","FolderVscodeOpen":"folder-vscode-open","FolderVscode":"folder-vscode","FolderVueDirectivesOpen":"folder-vue-directives-open","FolderVueDirectives":"folder-vue-directives","FolderVueOpen":"folder-vue-open","FolderVue":"folder-vue","FolderVuepressOpen":"folder-vuepress-open","FolderVuepress":"folder-vuepress","FolderVuexStoreOpen":"folder-vuex-store-open","FolderVuexStore":"folder-vuex-store","FolderWakatimeOpen":"folder-wakatime-open","FolderWakatime":"folder-wakatime","FolderWebpackOpen":"folder-webpack-open","FolderWebpack":"folder-webpack","FolderWindowsOpen":"folder-windows-open","FolderWindows":"folder-windows","FolderWordpressOpen":"folder-wordpress-open","FolderWordpress":"folder-wordpress","FolderYarnOpen":"folder-yarn-open","FolderYarn":"folder-yarn","FolderZeaburOpen":"folder-zeabur-open","FolderZeabur":"folder-zeabur","Folder":"folder","Font":"font","Forth":"forth","Fortran":"fortran","Foxpro":"foxpro","Freemarker":"freemarker","Fsharp":"fsharp","Fusebox":"fusebox","Gamemaker":"gamemaker","Garden":"garden","Gatsby":"gatsby","Gcp":"gcp","Gemfile":"gemfile","GeminiAi":"gemini-ai","Gemini":"gemini","Git":"git","GithubActionsWorkflow":"github-actions-workflow","GithubSponsors":"github-sponsors","Gitlab":"gitlab","Gitpod":"gitpod","Gleam":"gleam","Gnuplot":"gnuplot","GoMod":"go-mod","Go":"go","GodotAssets":"godot-assets","Godot":"godot","Go_gopher":"go_gopher","Gradle":"gradle","GrafanaAlloy":"grafana-alloy","Grain":"grain","Graphcool":"graphcool","Graphql":"graphql","Gridsome":"gridsome","Groovy":"groovy","Grunt":"grunt","Gulp":"gulp","H":"h","Hack":"hack","Hadolint":"hadolint","Haml":"haml","Handlebars":"handlebars","Hardhat":"hardhat","Harmonix":"harmonix","Haskell":"haskell","Haxe":"haxe","Hcl":"hcl","Hcl_light":"hcl_light","Helm":"helm","Heroku":"heroku","Hex":"hex","Histoire":"histoire","Hjson":"hjson","Horusec":"horusec","Hosts":"hosts","Hosts_light":"hosts_light","Hpp":"hpp","Html":"html","Http":"http","Huff":"huff","Huff_light":"huff_light","Hurl":"hurl","Husky":"husky","I18n":"i18n","Idris":"idris","IfanrCloud":"ifanr-cloud","Image":"image","Imba":"imba","Installation":"installation","Ionic":"ionic","Istanbul":"istanbul","Jar":"jar","Java":"java","Javaclass":"javaclass","JavascriptMap":"javascript-map","Javascript":"javascript","Jenkins":"jenkins","Jest":"jest","Jinja":"jinja","Jinja_light":"jinja_light","Jsconfig":"jsconfig","Json":"json","Jsr":"jsr","Jsr_light":"jsr_light","Julia":"julia","Jupyter":"jupyter","Just":"just","Karma":"karma","Kcl":"kcl","Key":"key","Keystatic":"keystatic","Kivy":"kivy","Kl":"kl","Knip":"knip","Kotlin":"kotlin","Kubernetes":"kubernetes","Kusto":"kusto","Label":"label","Laravel":"laravel","Latexmk":"latexmk","Lbx":"lbx","Lefthook":"lefthook","Lerna":"lerna","Less":"less","Liara":"liara","Lib":"lib","Lighthouse":"lighthouse","Lilypond":"lilypond","Lintstaged":"lintstaged","Liquid":"liquid","Lisp":"lisp","Livescript":"livescript","Lock":"lock","Log":"log","Lolcode":"lolcode","Lottie":"lottie","Lua":"lua","Luau":"luau","Lyric":"lyric","Makefile":"makefile","MarkdocConfig":"markdoc-config","Markdoc":"markdoc","Markdown":"markdown","Markdownlint":"markdownlint","Markojs":"markojs","Mathematica":"mathematica","Matlab":"matlab","Maven":"maven","Mdsvex":"mdsvex","Mdx":"mdx","Mercurial":"mercurial","Merlin":"merlin","Mermaid":"mermaid","Meson":"meson","MinecraftFabric":"minecraft-fabric","Minecraft":"minecraft","Mint":"mint","Mjml":"mjml","Mocha":"mocha","Modernizr":"modernizr","Mojo":"mojo","Moon":"moon","Moonscript":"moonscript","Mxml":"mxml","NanoStaged":"nano-staged","NanoStaged_light":"nano-staged_light","Ndst":"ndst","Nest":"nest","Netlify":"netlify","Netlify_light":"netlify_light","Next":"next","Next_light":"next_light","Nginx":"nginx","NgrxActions":"ngrx-actions","NgrxEffects":"ngrx-effects","NgrxEntity":"ngrx-entity","NgrxReducer":"ngrx-reducer","NgrxSelectors":"ngrx-selectors","NgrxState":"ngrx-state","Nim":"nim","Nix":"nix","Nodejs":"nodejs","Nodejs_alt":"nodejs_alt","Nodemon":"nodemon","Npm":"npm","Nuget":"nuget","Nunjucks":"nunjucks","Nuxt":"nuxt","Nx":"nx","ObjectiveC":"objective-c","ObjectiveCpp":"objective-cpp","Ocaml":"ocaml","Odin":"odin","Opa":"opa","Opam":"opam","Openapi":"openapi","Openapi_light":"openapi_light","Otne":"otne","Oxlint":"oxlint","Packship":"packship","Palette":"palette","Panda":"panda","Parcel":"parcel","Pascal":"pascal","Pawn":"pawn","Payload":"payload","Payload_light":"payload_light","Pdf":"pdf","Pdm":"pdm","Percy":"percy","Perl":"perl","PhpCsFixer":"php-cs-fixer","Php":"php","Phpstan":"phpstan","Phpunit":"phpunit","Php_elephant":"php_elephant","Php_elephant_pink":"php_elephant_pink","Pinejs":"pinejs","Pipeline":"pipeline","Pkl":"pkl","Plastic":"plastic","Playwright":"playwright","Plop":"plop","Pm2Ecosystem":"pm2-ecosystem","Pnpm":"pnpm","Pnpm_light":"pnpm_light","Poetry":"poetry","Postcss":"postcss","Posthtml":"posthtml","Powerpoint":"powerpoint","Powershell":"powershell","PreCommit":"pre-commit","Prettier":"prettier","Prisma":"prisma","Processing":"processing","Prolog":"prolog","Prompt":"prompt","Proto":"proto","Protractor":"protractor","Pug":"pug","Puppet":"puppet","Puppeteer":"puppeteer","Purescript":"purescript","PythonMisc":"python-misc","Python":"python","Pytorch":"pytorch","Qsharp":"qsharp","Quarto":"quarto","Quasar":"quasar","Quokka":"quokka","Qwik":"qwik","R":"r","Racket":"racket","Raml":"raml","Razor":"razor","Rbxmk":"rbxmk","Rc":"rc","React":"react","React_ts":"react_ts","Readme":"readme","Reason":"reason","Red":"red","ReduxAction":"redux-action","ReduxReducer":"redux-reducer","ReduxSelector":"redux-selector","ReduxStore":"redux-store","Regedit":"regedit","Remark":"remark","Remix":"remix","Remix_light":"remix_light","Renovate":"renovate","Replit":"replit","RescriptInterface":"rescript-interface","Rescript":"rescript","Restql":"restql","Riot":"riot","Roadmap":"roadmap","Roblox":"roblox","Robot":"robot","Robots":"robots","Rocket":"rocket","Rojo":"rojo","Rollup":"rollup","Rome":"rome","Routing":"routing","Rspec":"rspec","Rubocop":"rubocop","Rubocop_light":"rubocop_light","Ruby":"ruby","Ruff":"ruff","Rust":"rust","Salesforce":"salesforce","San":"san","Sas":"sas","Sass":"sass","Sbt":"sbt","Scala":"scala","Scheme":"scheme","Scons":"scons","Scons_light":"scons_light","Screwdriver":"screwdriver","Search":"search","SemanticRelease":"semantic-release","SemanticRelease_light":"semantic-release_light","Semgrep":"semgrep","Sentry":"sentry","Sequelize":"sequelize","Serverless":"serverless","Settings":"settings","Shader":"shader","Silverstripe":"silverstripe","Simulink":"simulink","Siyuan":"siyuan","Sketch":"sketch","Slim":"slim","Slint":"slint","Slug":"slug","Smarty":"smarty","Sml":"sml","Snakemake":"snakemake","Snapcraft":"snapcraft","Snowpack":"snowpack","Snowpack_light":"snowpack_light","Snyk":"snyk","Solidity":"solidity","Sonarcloud":"sonarcloud","Spwn":"spwn","Stackblitz":"stackblitz","Stan":"stan","Steadybit":"steadybit","Stencil":"stencil","Stitches":"stitches","Stitches_light":"stitches_light","Storybook":"storybook","Stryker":"stryker","Stylable":"stylable","Stylelint":"stylelint","Stylelint_light":"stylelint_light","Stylus":"stylus","Sublime":"sublime","Subtitles":"subtitles","Supabase":"supabase","Svelte":"svelte","Svg":"svg","Svgo":"svgo","Svgr":"svgr","Swagger":"swagger","Sway":"sway","Swc":"swc","Swift":"swift","Syncpack":"syncpack","Systemd":"systemd","Systemd_light":"systemd_light","Table":"table","Tailwindcss":"tailwindcss","Taskfile":"taskfile","Tauri":"tauri","Taze":"taze","Tcl":"tcl","Teal":"teal","Templ":"templ","Template":"template","Terraform":"terraform","TestJs":"test-js","TestJsx":"test-jsx","TestTs":"test-ts","Tex":"tex","Textlint":"textlint","Tilt":"tilt","Tldraw":"tldraw","Tldraw_light":"tldraw_light","Tobi":"tobi","Tobimake":"tobimake","Todo":"todo","Toml":"toml","Toml_light":"toml_light","Travis":"travis","Tree":"tree","Trigger":"trigger","Tsconfig":"tsconfig","Tsdoc":"tsdoc","Tsil":"tsil","Tune":"tune","Turborepo":"turborepo","Turborepo_light":"turborepo_light","Twig":"twig","Twine":"twine","TypescriptDef":"typescript-def","Typescript":"typescript","Typst":"typst","Umi":"umi","Uml":"uml","Uml_light":"uml_light","Unity":"unity","Unocss":"unocss","Url":"url","Uv":"uv","Vagrant":"vagrant","Vala":"vala","VanillaExtract":"vanilla-extract","Varnish":"varnish","Vedic":"vedic","Velite":"velite","Velocity":"velocity","Vercel":"vercel","Vercel_light":"vercel_light","Verdaccio":"verdaccio","Verified":"verified","Verilog":"verilog","Vfl":"vfl","Video":"video","Vim":"vim","Virtual":"virtual","Visualstudio":"visualstudio","Vite":"vite","Vitest":"vitest","Vlang":"vlang","Vscode":"vscode","VueConfig":"vue-config","Vue":"vue","VuexStore":"vuex-store","Wakatime":"wakatime","Wakatime_light":"wakatime_light","Wallaby":"wallaby","Wally":"wally","Watchman":"watchman","Webassembly":"webassembly","Webhint":"webhint","Webpack":"webpack","Wepy":"wepy","Werf":"werf","Windicss":"windicss","Wolframlanguage":"wolframlanguage","Word":"word","Wrangler":"wrangler","Wxt":"wxt","Xaml":"xaml","Xmake":"xmake","Xml":"xml","Yaml":"yaml","Yang":"yang","Yarn":"yarn","Zeabur":"zeabur","Zeabur_light":"zeabur_light","Zig":"zig","Zip":"zip"};
