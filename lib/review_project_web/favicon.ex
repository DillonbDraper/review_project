defmodule ReviewProjectWeb.Favicon do
  @moduledoc "Canonical favicon URLs versioned by content, including in development."

  def path(format) when format in [:svg, :ico] do
    asset = "/favicon.#{format}"
    content = File.read!(Application.app_dir(:review_project, "priv/static" <> asset))

    version =
      :crypto.hash(:sha256, content)
      |> Base.encode16(case: :lower)
      |> binary_part(0, 12)

    # These small canonical files use their own content version. This also
    # avoids an old digest manifest selecting a previous favicon after an edit.
    ReviewProjectWeb.Endpoint.path(asset) <> "?v=" <> version
  end
end
