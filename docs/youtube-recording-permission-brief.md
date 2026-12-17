# YouTube standalone recording: review brief

Status: draft for owner/platform/legal review, 2026-11-29. Nothing has been
submitted or sent to YouTube. This requests clarification/permission; it does not
assert that the proposed feature complies or that approval is available.

Technical follow-up, 2026-12-01: the [real-source recording spike](youtube-recording-real-source-spike.md)
captures Blender's Creative Commons film through its official YouTube upload and
passes the short Chrome export checks. This supersedes the earlier absence of a
real-source technical test, without resolving the platform permission questions
in this brief. No approval request has been submitted.

## Proposed feature to describe accurately

ReviewProject is a browser-based video discussion application. A future recording
feature would let a participant save a standalone composite video containing the
visible official YouTube player, participant cameras and mixed discussion/source
audio. Chat bookmarks would seek within the saved recording. Recording would be
local to the participant's browser/device. Future paid access is contemplated;
recording is excluded from the current free release.

The technical candidate uses the supported YouTube iframe and documented playback
API. A deliberate user action opens the browser's native screen-sharing picker;
the user selects the application's tab and tab audio. Region Capture crops the
app-owned player rectangle. The recording retains the full visible player region,
including displayed controls, branding and any ads that appear. Source audio is
mixed with the discussion once, rather than downloaded separately. VP8/Opus is
encoded locally into an indexed WebM with a bookmark sidecar. Reopening that file
would not require YouTube to remain available. There is no yt-dlp, CDN URL
extraction, private iframe DOM access, ad blocking or protection bypass.

The owned-media prototype proves only generic capture mechanics. It does not
establish actual YouTube copying permission, complete cross-browser support or
behavior for protected/ad-supported YouTube content. An authorized test video has
been requested from the owner and remains unresolved at the time of this report.

## Policy basis and unresolved questions

[Developer Policies](https://developers.google.com/youtube/terms/developer-policies),
E.1, require prior written approval for storing audiovisual copies and restrict
offline playback. I.6–I.9 also address player modification, audio/video components
and background-player features. Copyright/content authorization is a separate
question from platform permission; an upload owner's consent alone does not
establish a YouTube exception.

Ask for an explicit written determination covering the entire proposed workflow:

1. Can this API client offer user-initiated local tab recording containing YouTube
   imagery and source audio, with a downloadable/offline composite output?
2. Can that output retain source audio while mixing conference microphones and
   displaying participant cameras beside the complete player image?
3. What restrictions apply to cropping/resizing, displayed player controls,
   branding and ads in the captured output?
4. Can discussion recording continue after a focus/tab change while YouTube is
   paused/unavailable, and what visible-player behavior is required?
5. What additional permissions, review conditions, disclosures or restrictions
   apply to a future paid feature and the eligible source material?

The feature must distinguish keeping the recorder active from continuing
YouTube playback while the source is not visible. A browser's capture permission
or reported visibility state is not a platform approval.

## Review channel and materials

YouTube's [compliance guidance](https://developers.google.com/youtube/terms/developer-policies-guide)
directs developers with unresolved use cases to an API Compliance Audit. Its
[current linked form](https://support.google.com/youtube/contact/yt_api_form)
is presented as a Data API audit/quota form and asks for organization/client and
project details. Confirm the correct channel for an IFrame API recording exception;
a quota grant should not be treated as written approval for the behaviors above.
Use an existing YouTube/Google contact if available.

The owner would need to supply the application URL, legal/contact details, any
relevant API project identity, test-source permissions and existing agreements.
Provide this workflow description, UI/capture-flow diagrams and the owned-media
export demo. State the planned business model and the browser limitations. Do not
include disposable research login tokens, local profile data or unrelated media.

If the requested standalone use is not approved, a separate original video file
supplied under suitable rights can use the already tested local-file recording
path. The synchronized official-embed viewer remains an alternative requiring
its own review; it is not the owner's preferred result.
