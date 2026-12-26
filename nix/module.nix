{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.mailwoman;

  modeBinary = {
    api = "${cfg.package}/bin/mailwoman";
    nominatim = "${cfg.package}/bin/mailwoman-nominatim";
    photon = "${cfg.package}/bin/mailwoman-photon";
    libpostal = "${cfg.package}/bin/mailwoman-libpostal";
  }.${cfg.mode};

  apiArgs =
    [
      "serve"
      "--host"
      cfg.host
      "--port"
      (toString cfg.port)
      "--cpus"
      (toString cfg.workers)
    ]
    ++ lib.optionals (cfg.profile != null) [
      "--profile"
      cfg.profile
    ]
    ++ lib.optionals (cfg.capabilities != [ ]) [
      "--enable"
      (lib.concatStringsSep "," cfg.capabilities)
    ]
    ++ lib.optionals (!cfg.cors) [ "--no-cors" ]
    ++ lib.optionals (cfg.tilesDir != null) [
      "--tiles-dir"
      (toString cfg.tilesDir)
    ];

  dropInArgs =
    [
      "serve"
      "--host"
      cfg.host
      "--port"
      (toString cfg.port)
    ]
    ++ lib.optionals (!cfg.cors) [ "--no-cors" ]
    ++ lib.optionals (cfg.candidateDatabase != null && (cfg.mode == "nominatim" || cfg.mode == "photon")) [
      "--candidate-db"
      (toString cfg.candidateDatabase)
    ];

  execArgs = if cfg.mode == "api" then apiArgs else dropInArgs;

  extraNodePaths = map (pkg: "${pkg}/lib/node_modules/mailwoman-runtime/node_modules") cfg.extraWeights;

  serviceEnv =
    {
      MAILWOMAN_DATA_ROOT = toString cfg.dataDir;
      MAILWOMAN_HOST = cfg.host;
      MAILWOMAN_PORT = toString cfg.port;
      MAILWOMAN_BATCH_MAX = toString cfg.batchMax;
      MAILWOMAN_LOG_REDACT = if cfg.logRedact then "1" else "0";
      NODE_COMPILE_CACHE = "%C/mailwoman/compile-cache";
    }
    // lib.optionalAttrs (cfg.baseURL != null) {
      MAILWOMAN_BASE_URL = cfg.baseURL;
    }
    // lib.optionalAttrs (cfg.tilesDir != null) {
      MAILWOMAN_TILES_DIR = toString cfg.tilesDir;
    }
    // lib.optionalAttrs (cfg.poiDatabase != null) {
      MAILWOMAN_POI_DB = toString cfg.poiDatabase;
    }
    // lib.optionalAttrs (cfg.candidateDatabase != null) {
      MAILWOMAN_CANDIDATE_DB = toString cfg.candidateDatabase;
    }
    // lib.optionalAttrs (cfg.dataPolicy != null) {
      MAILWOMAN_DATA_POLICY = cfg.dataPolicy;
    }
    // lib.optionalAttrs (cfg.sourceOrder != null) {
      MAILWOMAN_SOURCE_ORDER = cfg.sourceOrder;
    }
    // lib.optionalAttrs (cfg.licenseKeyFile != null) {
      MAILWOMAN_CONFIG_DIR = "%t/mailwoman/config";
    }
    // lib.optionalAttrs (extraNodePaths != [ ]) {
      NODE_PATH = lib.concatStringsSep ":" extraNodePaths;
    };

  dataPullArgs =
    [
      "data"
      "pull"
    ]
    ++ lib.optionals (cfg.dataPull.bundles != [ ]) cfg.dataPull.bundles
    ++ lib.optionals (cfg.dataPull.only != null) [
      "--only"
      cfg.dataPull.only
    ]
    ++ lib.optionals (cfg.dataPull.host != null) [
      "--host"
      cfg.dataPull.host
    ];
in
{
  options.services.mailwoman = {
    enable = lib.mkEnableOption "Mailwoman postal-address parser, geocoder, and OGC API service";

    package = lib.mkOption {
      type = lib.types.package;
      description = "Mailwoman runtime package providing mailwoman and drop-in binaries.";
    };

    extraWeights = lib.mkOption {
      type = lib.types.listOf lib.types.package;
      default = [ ];
      description = "Additional locale weight packages added to NODE_PATH.";
    };

    mode = lib.mkOption {
      type = lib.types.enum [
        "api"
        "nominatim"
        "photon"
        "libpostal"
      ];
      default = "api";
      description = "HTTP interface mode to serve.";
    };

    profile = lib.mkOption {
      type = lib.types.nullOr (
        lib.types.enum [
          "parse-only"
          "geocoder"
          "tiles-only"
          "full"
        ]
      );
      default = null;
      description = "Capability profile passed to `mailwoman serve --profile`.";
    };

    capabilities = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Explicit capability list passed to `mailwoman serve --enable`.";
    };

    host = lib.mkOption {
      type = lib.types.str;
      default = "127.0.0.1";
      description = "Listen host address.";
    };

    port = lib.mkOption {
      type = lib.types.port;
      default = 9895;
      description = "Listen TCP port.";
    };

    workers = lib.mkOption {
      type = lib.types.ints.positive;
      default = 1;
      description = "Explicit worker count passed via `--cpus` so cluster sizing respects MemoryMax.";
    };

    baseURL = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Public base URL for OGC links and TileJSON templates.";
    };

    cors = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Whether the server emits CORS headers.";
    };

    openFirewall = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Open `services.mailwoman.port` in the NixOS firewall.";
    };

    dataDir = lib.mkOption {
      type = lib.types.path;
      default = "/var/lib/mailwoman";
      description = "Directory mounted read-only into mailwoman.service for gazetteer databases.";
    };

    tilesDir = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      description = "Optional directory of local .pmtiles archives served when tiles are enabled.";
    };

    poiDatabase = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      description = "Optional path to a local POI SQLite database.";
    };

    candidateDatabase = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      description = "Optional explicit path to candidate.db.";
    };

    dataPolicy = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Optional MAILWOMAN_DATA_POLICY expression (standard, strict, or no-* rules).";
    };

    sourceOrder = lib.mkOption {
      type = lib.types.nullOr (
        lib.types.enum [
          "registers-first"
          "osm-first"
          "osm-first-strict"
        ]
      );
      default = null;
      description = "Optional retrieval source order.";
    };

    batchMax = lib.mkOption {
      type = lib.types.ints.positive;
      default = 500;
      description = "Maximum row count accepted by /batch and /parse/batch.";
    };

    logRedact = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Redact raw address strings from structured server logs.";
    };

    licenseKeyFile = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      description = ''
        Runtime path to a commercial Mailwoman license token file.
        Loaded via systemd LoadCredential and staged to %t/mailwoman/config/license/key (mode 0400),
        never copied into /nix/store.
      '';
    };

    environmentFile = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      description = "Optional systemd EnvironmentFile for additional secrets or overrides.";
    };

    memoryMax = lib.mkOption {
      type = lib.types.str;
      default = "2G";
      description = "systemd MemoryMax cgroup ceiling for mailwoman.service.";
    };

    dataPull = {
      enable = lib.mkEnableOption "privilege-separated periodic `mailwoman data pull` updater";

      bundles = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [ ];
        description = "Data bundle names passed to `mailwoman data pull`.";
      };

      only = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        description = "Optional `--only` selector passed to `mailwoman data pull`.";
      };

      host = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        description = "Optional `--host` mirror URL passed to `mailwoman data pull`.";
      };

      schedule = lib.mkOption {
        type = lib.types.str;
        default = "weekly";
        description = "systemd OnCalendar schedule for `mailwoman-data-pull.timer`.";
      };

      reloadAfterPull = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "Send SIGHUP (`systemctl reload mailwoman.service`) after a successful data pull.";
      };
    };
  };

  config = lib.mkIf cfg.enable {
    networking.firewall.allowedTCPPorts = lib.mkIf cfg.openFirewall [ cfg.port ];

    users.users.mailwoman = lib.mkIf cfg.dataPull.enable {
      isSystemUser = true;
      group = "mailwoman";
      home = toString cfg.dataDir;
    };

    users.groups.mailwoman = lib.mkIf cfg.dataPull.enable { };

    systemd.tmpfiles.rules = lib.optionals cfg.dataPull.enable [
      "d ${toString cfg.dataDir} 0750 mailwoman mailwoman -"
    ];

    systemd.services.mailwoman = {
      description = "Mailwoman postal-address parser, geocoder, and OGC API";
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];
      wantedBy = [ "multi-user.target" ];

      environment = serviceEnv;

      serviceConfig = {
        Type = "simple";
        DynamicUser = !cfg.dataPull.enable;
        User = lib.mkIf cfg.dataPull.enable "mailwoman";
        Group = lib.mkIf cfg.dataPull.enable "mailwoman";

        ExecStartPre = lib.optionals (cfg.licenseKeyFile != null) [
          (pkgs.writeShellScript "mailwoman-stage-license" ''
            install -d -m 0700 "$RUNTIME_DIRECTORY/config/license"
            install -m 0400 "$CREDENTIALS_DIRECTORY/license-key" "$RUNTIME_DIRECTORY/config/license/key"
          '')
        ];

        ExecStart = "${modeBinary} ${lib.escapeShellArgs execArgs}";
        ExecReload = "${pkgs.coreutils}/bin/kill -HUP $MAINPID";
        Restart = "on-failure";
        RestartSec = 5;
        TimeoutStopSec = 15;
        MemoryMax = cfg.memoryMax;

        CacheDirectory = "mailwoman";
        RuntimeDirectory = "mailwoman";
        WorkingDirectory = "${cfg.package}/lib/node_modules/mailwoman-runtime";

        # Hardened sandbox: mailwoman.service never writes to dataDir even when dataPull is enabled.
        # MemoryDenyWriteExecute is intentionally omitted because V8 JIT and WASM require RWX mappings.
        NoNewPrivileges = true;
        PrivateTmp = true;
        PrivateDevices = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectControlGroups = true;
        RestrictNamespaces = true;
        RestrictRealtime = true;
        RestrictSUIDSGID = true;
        LockPersonality = true;
        ReadOnlyPaths =
          [ (toString cfg.dataDir) ]
          ++ lib.optionals (cfg.tilesDir != null) [ (toString cfg.tilesDir) ];

        LoadCredential = lib.optionals (cfg.licenseKeyFile != null) [
          "license-key:${toString cfg.licenseKeyFile}"
        ];
        EnvironmentFile = lib.optional (cfg.environmentFile != null) (toString cfg.environmentFile);
      };
    };

    systemd.services.mailwoman-data-pull = lib.mkIf cfg.dataPull.enable {
      description = "Mailwoman privilege-separated geographic data updater";
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];

      environment = {
        MAILWOMAN_DATA_ROOT = toString cfg.dataDir;
      };

      serviceConfig = {
        Type = "oneshot";
        User = "mailwoman";
        Group = "mailwoman";
        ExecStart = "${cfg.package}/bin/mailwoman ${lib.escapeShellArgs dataPullArgs}";
        ExecStartPost = lib.optionals cfg.dataPull.reloadAfterPull [
          "+${pkgs.systemd}/bin/systemctl try-reload-or-restart mailwoman.service"
        ];
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        ReadWritePaths = [ (toString cfg.dataDir) ];
      };
    };

    systemd.timers.mailwoman-data-pull = lib.mkIf cfg.dataPull.enable {
      description = "Periodic Mailwoman data bundle refresh";
      wantedBy = [ "timers.target" ];
      timerConfig = {
        OnCalendar = cfg.dataPull.schedule;
        Persistent = true;
        RandomizedDelaySec = "15m";
      };
    };
  };
}
