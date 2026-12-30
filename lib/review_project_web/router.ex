defmodule ReviewProjectWeb.Router do
  use ReviewProjectWeb, :router

  import ReviewProjectWeb.UserAuth

  pipeline :browser do
    plug :accepts, ["html"]
    plug :fetch_session
    plug :fetch_live_flash
    plug :put_root_layout, html: {ReviewProjectWeb.Layouts, :root}
    plug :protect_from_forgery
    plug :put_secure_browser_headers
    plug :fetch_current_scope_for_user
  end

  pipeline :api do
    plug :accepts, ["json"]
  end

  # Public liveness only: no session, database access, or LiveView authentication.
  scope "/", ReviewProjectWeb do
    pipe_through :api
    get "/healthz", HealthController, :show
  end

  scope "/", ReviewProjectWeb do
    pipe_through :browser

    # Hologram.Router serves the landing page at / and the workspace at /watch.
    get "/room-session", RoomController, :session
    get "/room-sign-in", RoomController, :sign_in

    # Admitted guests have no account. Controllers validate live membership and
    # upload authority after the browser pipeline verifies session and CSRF.
    post "/rooms/:room_id/replay", ReplayController, :create
    get "/rooms/:room_id/replay/:id", ReplayController, :show
  end

  # Other scopes may use custom stacks.
  # scope "/api", ReviewProjectWeb do
  #   pipe_through :api
  # end

  # Enable LiveDashboard and Swoosh mailbox preview in development
  if Application.compile_env(:review_project, :dev_routes) do
    # If you want to use the LiveDashboard in production, you should put
    # it behind authentication and allow only admins to access it.
    # If your application does not have an admins-only section yet,
    # you can use Plug.BasicAuth to set up some basic authentication
    # as long as you are also using SSL (which you should anyway).
    import Phoenix.LiveDashboard.Router

    scope "/dev" do
      pipe_through :browser

      live_dashboard "/dashboard", metrics: ReviewProjectWeb.Telemetry
      forward "/mailbox", Plug.Swoosh.MailboxPreview
    end
  end

  ## Authentication routes

  scope "/", ReviewProjectWeb do
    pipe_through [:browser, :require_authenticated_user]

    # The settings page at /users/settings is ReviewProjectWeb.Hologram.SettingsPage,
    # served by Hologram.Router in the endpoint. Its password form posts here so
    # that the session is renewed by the Phoenix pipeline.
    post "/users/update-password", UserSessionController, :update_password
    get "/users/reauthenticate", UserSessionController, :reauthenticate
  end

  scope "/", ReviewProjectWeb do
    pipe_through [:browser]

    # Hologram owns the page paths for all HTTP methods. Keep native form
    # destinations separate so they reach Phoenix's CSRF and session plugs.
    post "/users/session", UserSessionController, :create
    post "/users/registrations", UserRegistrationController, :create
    post "/users/confirm-email", UserRegistrationController, :confirm
    post "/users/resend-confirmation", UserRegistrationController, :resend
    post "/users/request-password-reset", UserRegistrationController, :request_reset
    post "/users/save-new-password", UserRegistrationController, :reset
    get "/users/log-in/:token", UserRegistrationController, :retired_link
    delete "/users/log-out", UserSessionController, :delete

    get "/users/auth/:provider", UserOAuthController, :request
    get "/users/auth/:provider/callback", UserOAuthController, :callback
  end
end
