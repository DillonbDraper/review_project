{
  description = "Nix flake for the collaborative watch-party platform";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

  outputs =
    { self, ... }@inputs:

    let
      supportedSystems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forEachSupportedSystem = f:
        inputs.nixpkgs.lib.genAttrs supportedSystems (system:
          f {
            pkgs = import inputs.nixpkgs {
              inherit system;
              overlays = [ inputs.self.overlays.default ];
            };
          });
    in
    {
      overlays.default = final: prev: rec {
        erlang = prev.beam.interpreters.erlang_28; # compatible OTP for Elixir 1.20
        pkgs-beam = final.beam.packagesWith erlang;
        elixir = final.beamMinimal28Packages.elixir_1_20;
      };

      devShells = forEachSupportedSystem (
        { pkgs }:
        let
          # Niceties I find helpful for local development.  Completely optional to use.  If you
          # want to use and do not use a db container, just define a PGDATA env var where you keep your db
          dbstart = pkgs.writeShellScriptBin "dbstart" ''
            if [ ! -f "$PGDATA/PG_VERSION" ]; then
              echo "Initializing PostgreSQL database at $PGDATA..."
              # Superuser "postgres" with password "postgres" to match config/dev.exs +
              # config/test.exs. trust auth keeps local dev frictionless; the password is
              # still set so it works if auth is ever tightened.
              pwfile="$(mktemp)"
              printf '%s' "postgres" > "$pwfile"
              ${pkgs.postgresql_18}/bin/initdb -D "$PGDATA" \
                --no-locale --encoding=UTF8 \
                --username=postgres \
                --pwfile="$pwfile" \
                --auth-local=trust --auth-host=trust
              rm -f "$pwfile"
            fi

            if ! ${pkgs.postgresql_18}/bin/pg_ctl -D "$PGDATA" status >/dev/null; then
              echo "Starting PostgreSQL..."
              ${pkgs.postgresql_18}/bin/pg_ctl -D "$PGDATA" -l "$PGDATA/postgres.log" -o "-k '$PGHOST'" start
            else
              echo "PostgreSQL is already running."
            fi
          '';

          dbstop = pkgs.writeShellScriptBin "dbstop" ''
            ${pkgs.postgresql_18}/bin/pg_ctl -D "$PGDATA" stop
          '';

          dbstatus = pkgs.writeShellScriptBin "dbstatus" ''
            ${pkgs.postgresql_18}/bin/pg_ctl -D "$PGDATA" status
          '';
        in
        {
          default = pkgs.mkShell {
            packages = with pkgs; [
              # BEAM + web assets
              elixir
              git
              nodejs_24
              esbuild
              tailwindcss_4

              # DB + helpers
              postgresql_18
              dbstart
              dbstop
              dbstatus

              # LazyHTML can build Lexbor from source for tests.
              cmake

              # Recording verification and local TURN certificates
              ffmpeg-full
              openssl
            ] ++ pkgs.lib.optionals pkgs.stdenv.isLinux (with pkgs; [
              inotify-tools
              libnotify
            ]) ++ pkgs.lib.optionals pkgs.stdenv.isDarwin (with pkgs; [
              terminal-notifier
            ]);

            shellHook = ''
              export PGHOST=/tmp

              if [ -z "$PGDATA" ]; then
                export PGDATA="$PWD/.nix-data/db"
              fi

              mkdir -p "$PGDATA"

              # Use Nix-provided asset tool binaries instead of Phoenix-downloaded
              # generic Linux binaries, which do not run on NixOS without patching.
              export ESBUILD_PATH="${pkgs.esbuild}/bin/esbuild"
              export ESBUILD_VERSION="${pkgs.esbuild.version}"
              export TAILWIND_PATH="${pkgs.tailwindcss_4}/bin/tailwindcss"
              export TAILWIND_VERSION="${pkgs.tailwindcss_4.version}"

              echo "Environment loaded."
              echo "Postgres Data Path: $PGDATA"
            '';
          };
        }
      );
    };
}
