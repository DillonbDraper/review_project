defmodule ReviewProject.MixProject do
  use Mix.Project

  def project do
    [
      app: :review_project,
      version: "0.1.0",
      elixir: "~> 1.19",
      elixirc_paths: elixirc_paths(Mix.env()),
      start_permanent: Mix.env() == :prod,
      aliases: aliases(),
      deps: deps(),
      compilers: [:phoenix_live_view] ++ Mix.compilers() ++ [:hologram],
      listeners: [Phoenix.CodeReloader]
    ]
  end

  # Configuration for the OTP application.
  #
  # Type `mix help compile.app` for more information.
  def application do
    [
      mod: {ReviewProject.Application, []},
      extra_applications: [:logger, :runtime_tools]
    ]
  end

  def cli do
    [
      preferred_envs: [precommit: :test]
    ]
  end

  # Specifies which paths to compile per environment.
  defp elixirc_paths(:test), do: ["lib", "test/support"]
  defp elixirc_paths(_), do: ["lib"]

  # Specifies your project dependencies.
  #
  # Type `mix help deps` for examples and options.
  defp deps do
    [
      {:argon2_elixir, "~> 4.0"},
      {:ueberauth, "~> 0.10.8"},
      {:ueberauth_google, "~> 0.12.1"},
      {:phoenix, "~> 1.8.2"},
      {:phoenix_ecto, "~> 4.5"},
      {:ecto_sql, "~> 3.13"},
      {:postgrex, ">= 0.0.0"},
      {:phoenix_html, "~> 4.1"},
      {:phoenix_live_reload, "~> 1.2", only: :dev},
      {:tidewave, "~> 0.9", only: :dev},
      {:phoenix_live_view, "~> 1.1.0"},
      {:lazy_html, ">= 0.1.0"},
      {:phoenix_live_dashboard, "~> 0.8.3"},
      {:esbuild, "~> 0.10", runtime: Mix.env() == :dev},
      {:tailwind, "~> 0.3", runtime: Mix.env() == :dev},
      {:heroicons,
       github: "tailwindlabs/heroicons",
       tag: "v2.2.0",
       sparse: "optimized",
       app: false,
       compile: false,
       depth: 1},
      {:swoosh, "~> 1.16"},
      {:req, "~> 0.5"},
      {:telemetry_metrics, "~> 1.0"},
      {:telemetry_poller, "~> 1.0"},
      {:gettext, "~> 1.0"},
      {:jason, "~> 1.2"},
      {:dns_cluster, "~> 0.2.0"},
      {:bandit, "~> 1.5"},
      {:hologram, "~> 0.13.5"}
    ]
  end

  # Aliases are shortcuts or tasks specific to the current project.
  # For example, to install project dependencies and perform other setup tasks, run:
  #
  #     $ mix setup
  #
  # See the documentation for `Mix` for more info on aliases.
  defp aliases do
    [
      setup: ["deps.get", "ecto.setup", "assets.setup", "assets.build"],
      "compile.hologram": [&isolate_test_assets/1, "compile.hologram"],
      "ecto.setup": ["ecto.create", "ecto.migrate", "run priv/repo/seeds.exs"],
      "ecto.reset": ["ecto.drop", "ecto.setup"],
      test: ["ecto.create --quiet", "ecto.migrate --quiet", "test"],
      "assets.setup": ["tailwind.install --if-missing", "esbuild.install --if-missing"],
      "assets.build": [
        "compile",
        "tailwind review_project",
        "esbuild review_project",
        "esbuild local_media",
        "esbuild media_inspector",
        &copy_media_wasm/1
      ],
      "assets.deploy": [
        "tailwind review_project --minify",
        "esbuild review_project --minify",
        "esbuild local_media --minify",
        "esbuild media_inspector --minify",
        &copy_media_wasm/1,
        "phx.digest"
      ],
      precommit: ["compile --warnings-as-errors", "deps.unlock --unused", "format", "test"]
    ]
  end

  defp copy_media_wasm(_args) do
    File.mkdir_p!("priv/static/assets/slippi")
    manifest = File.read!("assets/vendor/slippi-player/manifest.json") |> Jason.decode!()

    File.cp!(
      "assets/vendor/slippi-player/manifest.json",
      "priv/static/assets/slippi/manifest.json"
    )

    for {name, url} <- manifest do
      source =
        if name == "worker.mjs",
          do: "assets/vendor/slippi-player/worker.mjs",
          else: "assets/vendor/slippi-player/zips/" <> name

      File.cp!(source, "priv/static" <> url)
    end

    for name <- ["NOTICES.txt", "provenance.json"] do
      File.cp!("assets/vendor/slippi-player/" <> name, "priv/static/assets/slippi/" <> name)
    end

    File.mkdir_p!("priv/static/assets/mediainfo")

    File.cp!(
      "assets/vendor/mediainfo/MediaInfoModule.wasm",
      "priv/static/assets/mediainfo/MediaInfoModule.wasm"
    )
  end

  # Mix normally symlinks the app's priv directory back to the checkout. Hologram
  # removes obsolete bundles on compilation, so tests must compile against their
  # own copy instead of deleting bundles used by a running development server.
  defp isolate_test_assets(_args) do
    if Mix.env() == :test do
      target = Path.join(Mix.Project.app_path(), "priv")

      case File.read_link(target) do
        {:ok, _source} ->
          File.rm!(target)
          File.cp_r!("priv", target)

        {:error, :enoent} ->
          File.cp_r!("priv", target)

        {:error, :einval} ->
          # Refresh screenshots and icons in an existing isolated test build.
          File.cp_r!("priv/static/images", Path.join(target, "static/images"))
      end
    end
  end
end
