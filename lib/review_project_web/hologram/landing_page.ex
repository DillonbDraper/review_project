defmodule ReviewProjectWeb.Hologram.LandingPage do
  @moduledoc "Public introduction to solo and shared video review."
  use Hologram.Page

  alias ReviewProjectWeb.Endpoint

  alias ReviewProjectWeb.Hologram.{
    Icon,
    LandingFeature,
    LandingSection,
    UserAuth,
    WorkspaceHeader,
    WorkspaceLayout
  }

  route "/"

  layout WorkspaceLayout,
    title: "Review · Watch together. Learn together.",
    description:
      "Watch YouTube videos, share files and review Slippi replays together with synchronized playback, voice chat and drawing tools.",
    skip_href: "#landing",
    skip_label: "Skip to content"

  middleware UserAuth, :mount_current_scope

  state :sources, :list
  state :drawing, :list
  state :room, :list

  @impl Page
  def init(_params, component, _server) do
    put_state(component,
      sources: [
        screenshot(
          "player",
          1010,
          743,
          "Armada and Hungrybox in the EVO 2016 Grand Finals, with Review’s drawing tools below the shared video."
        )
      ],
      drawing: [
        screenshot(
          "annotation",
          1119,
          1056,
          "A red arrow points up and right to an X above the players in a Slippi replay paused at 01:22."
        )
      ],
      room: [
        screenshot("people", 1119, 122, "Not Fiction hosting a review with Student and Grab"),
        screenshot(
          "discussion",
          548,
          1245,
          "Student: Can we go back to the first stock? Not Fiction: Sure " <>
            "Student: I feel like I always get grabbed in this scenario. " <>
            "Not Fiction: That aerial was really shallow.  Were you hungry in this game? Student: ...yes"
        ),
        screenshot(
          "permissions",
          548,
          1245,
          "Host controls for microphone, playback, drawing and source selection"
        )
      ]
    )
  end

  defp screenshot(name, width, height, alt) do
    %{
      src: Endpoint.static_path("/images/landing/#{name}.webp"),
      width: width,
      height: height,
      alt: alt
    }
  end

  @impl Page
  def template do
    ~HOLO"""
    <WorkspaceHeader wordmark={true} />

    <main id="landing" class="landing">
      <section class="landing-intro" aria-labelledby="landing-title">
        <h1 id="landing-title">Watch & Learn</h1>
        <p class="landing-lede">
          Review videos footage with friends, peers, and coaches.<br>
          Chat, voice, screen drawing, and recording, all in one place.
        </p>
        <a id="open-workspace" href="/watch" class="landing-cta">Open Workspace <Icon name="hero-arrow-right" /></a>

        <h2 class="sr-only">Getting started</h2>
        <div class="landing-benefits grid gap-5 md:grid-cols-2">
          <LandingFeature icon="hero-heart" title="Free to use">
            Sign in to host a room for up to five people, including you.
          </LandingFeature>
          <LandingFeature icon="hero-link" title="Easy to join">
            Send one invitation link for everyone. Only the host needs an account.
          </LandingFeature>
        </div>
      </section>

      <LandingSection id="landing-sources" title="Choose a video or replay" images={@sources}>
        <LandingFeature icon="hero-play-circle" title="YouTube">
          Paste a video link. Playback stays in sync through pauses and skips.
        </LandingFeature>
        <LandingFeature icon="hero-film" title="Your own videos">
          Share a compatible MP4 or WebM file up to 1 GiB directly from your browser, without uploading it to Review.
        </LandingFeature>
        <LandingFeature icon="hero-arrow-path" title="Slippi replays">
          Features support for .slp replay files, built on Slippi Lab.
        </LandingFeature>
      </LandingSection>

      <LandingSection id="landing-drawing" title="Break down every moment" images={@drawing}>
        <LandingFeature icon="pencil-line" title="Show, not just Tell">
          Pause a shared video file or replay. Circle a detail, highlight a path, or draw an arrow right on the frame.
        </LandingFeature>
        <LandingFeature icon="hero-clock" title="Jump back from chat">
          Messages and drawings carry a video timestamp. Anyone with playback control can seek to that point with a click.
        </LandingFeature>
      </LandingSection>

      <LandingSection id="landing-room" title="Bring everyone into the conversation" images={@room}>
        <LandingFeature icon="microphone" title="Built-in voice chat">
          Talk through things as they happen, or listen and type a question in chat. Your mic starts muted.
        </LandingFeature>
        <LandingFeature icon="lock-key" title="Host controls">
          Choose who can control playback, switch sources, draw, or speak. Set permissions for the whole room or for individual guests.
        </LandingFeature>
        <LandingFeature icon="video-camera" title="Session recording">
          Hosts can record a review and download the session to their computer when finished.
        </LandingFeature>
      </LandingSection>

      <section class="landing-close" aria-labelledby="landing-ready">
        <h2 id="landing-ready">Ready to start?</h2>
        <a id="open-workspace-bottom" href="/watch" class="landing-cta">Open Workspace <Icon name="hero-arrow-right" /></a>
      </section>
    </main>
    """
  end
end
