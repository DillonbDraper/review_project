defmodule ReviewProjectWeb.Hologram.WorkspaceLayout do
  @moduledoc "The Hologram document layout for the video workspace."
  use Hologram.Component

  alias ReviewProjectWeb.Hologram.{FlashGroup, UserAuth}

  prop :title, :string, default: "Video workspace · Review"

  prop :description, :string,
    default:
      "A focused workspace for watching videos, collecting thoughts, and making room for ideas."

  prop :referrer, :string, default: "strict-origin-when-cross-origin"
  prop :skip_href, :string, default: "#workspace"
  prop :skip_label, :string, default: "Skip to workspace"

  state :stylesheet_path, :string
  state :script_path, :string
  state :favicon_path, :string
  state :favicon_fallback_path, :string
  state :csrf_token, :string

  @impl Component
  def init(_props, component, server) do
    # Follow Phoenix's manifest configuration instead of Hologram's preference
    # for any fingerprinted file left in priv/static by a production build.
    stylesheet_path = ReviewProjectWeb.Endpoint.static_path("/assets/css/app.css")
    script_path = ReviewProjectWeb.Endpoint.static_path("/assets/js/app.js")
    {csrf_token, server} = UserAuth.csrf_token(server)

    {put_state(component,
       stylesheet_path: stylesheet_path,
       script_path: script_path,
       favicon_path: ReviewProjectWeb.Favicon.path(:svg),
       favicon_fallback_path: ReviewProjectWeb.Favicon.path(:ico),
       csrf_token: csrf_token
     ), server}
  end

  @impl Component
  def template do
    ~HOLO"""
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="csrf-token" content={@csrf_token} />
        <meta name="description" content={@description} />
        <meta name="referrer" content={@referrer} />
        <title>{@title}</title>
        <link rel="icon" type="image/x-icon" sizes="16x16 32x32 48x48" href={@favicon_fallback_path} />
        <link rel="icon" type="image/svg+xml" sizes="any" href={@favicon_path} />
        <link rel="stylesheet" href={@stylesheet_path} />
        <script defer src={@script_path}></script>
        <Hologram.UI.Runtime />
      </head>
      <body class="review-workspace">
        <a href={@skip_href} class="skip-link">{@skip_label}</a>
        <FlashGroup cid="flash-group" />
        <slot />
      </body>
    </html>
    """
  end
end
