import { describe, it, expect } from "vitest";
import { resolve } from "../../src/resolver/resolve";
import {
  realMatchers,
  aConfigOf,
  aNavigation,
  aNavigationFromALinkOn,
  theDefaultContainer,
  aThrowaway,
  theContainerNamed,
} from "./helpers";
import type { Rule } from "../../src/resolver/types";

const deps = realMatchers();

const gmail: Rule = { match: ["mail.google.com"], action: { kind: "open", containers: ["Gmail"] } };
const inheritGoogle: Rule = { match: ["accounts.google.com"], action: { kind: "inherit" } };
const ignorePocket: Rule = { match: ["getpocket.com"], action: { kind: "ignore" } };
const redirTco: Rule = { match: ["t.co"], action: { kind: "redirector" } };
const pinterestTemp: Rule = { match: ["pinterest.com"], action: { kind: "open", containers: ["Temporary"] } };

describe("resolve — exemptions & single open", () => {
  it("single open reopens a blank tab into the named container", () => {
    expect(resolve(aNavigation("https://mail.google.com/"), aConfigOf([gmail]), deps))
      .toEqual({ kind: "reopen", into: { kind: "permanent", name: "Gmail" } });
  });

  it("single open stays when already in the target container (F2 guard)", () => {
    expect(resolve(
      aNavigation("https://mail.google.com/", { url: "https://mail.google.com/", container: theContainerNamed("Gmail") }),
      aConfigOf([gmail]), deps,
    )).toEqual({ kind: "stay" });
  });

  // The mirror of the F2 guard: "already contained" is the container's identity, not its
  // kind. Comparing kinds alone answers "stay" for every permanent container, so a rule
  // would move a tab once — leaving the default container — and never again.
  it("single open reopens a tab that is in a *different* named container", () => {
    expect(resolve(
      aNavigation("https://mail.google.com/", { url: "https://mail.google.com/", container: theContainerNamed("Work") }, theContainerNamed("Work")),
      aConfigOf([gmail]), deps,
    )).toEqual({ kind: "reopen", into: { kind: "permanent", name: "Gmail" } });
  });

  it("inherit keeps the initiating container", () => {
    expect(resolve(
      aNavigation("https://accounts.google.com/", { url: "https://x.com/", container: theContainerNamed("Work") }, theContainerNamed("Work")),
      aConfigOf([inheritGoogle]), deps,
    )).toEqual({ kind: "stay" });
  });

  it("inherit reopens into the initiator when the tab is elsewhere", () => {
    expect(resolve(
      aNavigation("https://accounts.google.com/", { url: "https://x.com/", container: theDefaultContainer }, theContainerNamed("Work")),
      aConfigOf([inheritGoogle]), deps,
    )).toEqual({ kind: "reopen", into: { kind: "permanent", name: "Work" } });
  });

  it("inherit from a blank tab with no initiator resolves to default", () => {
    expect(resolve(aNavigation("https://accounts.google.com/"), aConfigOf([inheritGoogle]), deps))
      .toEqual({ kind: "reopen", into: { kind: "default" } });
  });

  // The common inherit case, and the one where "already there" has no name to compare: a
  // same-tab hop inside the throwaway the initiator is browsing in. Two throwaways are
  // indistinguishable to the resolver, so demanding an identity here would reopen an SSO
  // hop into a second throwaway and log the user out mid-flow.
  it("inherit stays in the throwaway the initiator is already browsing in", () => {
    expect(resolve(
      aNavigation("https://accounts.google.com/", { url: "https://x.com/", container: aThrowaway }, aThrowaway),
      aConfigOf([inheritGoogle]), deps,
    )).toEqual({ kind: "stay" });
  });

  it("ignore leaves the tab alone", () => {
    expect(resolve(
      aNavigation("https://getpocket.com/", { url: "https://x.com/", container: theContainerNamed("Work") }, theContainerNamed("Work")),
      aConfigOf([ignorePocket]), deps,
    )).toEqual({ kind: "leaveAlone" });
  });

  it("redirector does not isolate the hop (stays in current)", () => {
    expect(resolve(
      aNavigation("https://t.co/abc", { url: "https://x.com/", container: aThrowaway }, aThrowaway),
      aConfigOf([redirTco]), deps,
    )).toEqual({ kind: "stay" });
  });

  // `stay` for a redirector means *this tab, wherever it is*, not "wherever the click came
  // from". The two only differ in the shim-in-another-container case, where routing the hop
  // spends a reopen on a url the user never sees and the destination is decided one
  // navigation later anyway.
  it("redirector stays put even when the initiator is somewhere else", () => {
    expect(resolve(
      aNavigation("https://t.co/abc", { url: "https://x.com/", container: theContainerNamed("Work") }, theContainerNamed("Personal")),
      aConfigOf([redirTco]), deps,
    )).toEqual({ kind: "stay" });
  });
});

describe("resolve — disposable path + continuity", () => {
  it("unmatched blank tab opens a fresh temporary", () => {
    expect(resolve(aNavigation("https://reddit.com/"), aConfigOf(), deps))
      .toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  it("same registrable domain keeps the current temporary", () => {
    expect(resolve(
      aNavigation("https://old.reddit.com/", { url: "https://reddit.com/", container: aThrowaway }),
      aConfigOf(), deps,
    )).toEqual({ kind: "stay" });
  });

  it("different site isolates into a new temporary", () => {
    expect(resolve(
      aNavigation("https://imgur.com/", { url: "https://reddit.com/", container: aThrowaway }),
      aConfigOf(), deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  // http is a browsed page like any other. Reading only https as one sends every plain-http
  // tab down the "nobody has browsed here yet" branch, which keeps the throwaway wherever
  // the tab is going — so one LAN box or un-upgraded site follows the user across the web.
  it("a plain-http page still answers the continuity question", () => {
    expect(resolve(
      aNavigation("https://imgur.com/", { url: "http://reddit.com/", container: aThrowaway }),
      aConfigOf(), deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  // `view-source:https://reddit.com/` is what makes the anchor load-bearing: an unanchored
  // test finds "https:" inside it and reads the tab as being ON reddit.com. The tab is
  // showing source, not browsing, so it keeps its container rather than buying a throwaway
  // off a comparison against a url that names no page.
  it("a tab showing source is not read as a page on the site it prints", () => {
    expect(resolve(
      aNavigation("https://imgur.com/", { url: "view-source:https://reddit.com/", container: aThrowaway }),
      aConfigOf(), deps,
    )).toEqual({ kind: "stay" });
  });

  it("group members share continuity across registrable domains", () => {
    const cfg = aConfigOf([], [{ match: ["google.com", "youtube.com"] }]);
    expect(resolve(
      aNavigation("https://youtube.com/", { url: "https://google.com/", container: aThrowaway }),
      cfg, deps,
    )).toEqual({ kind: "stay" });
  });

  // An auto-temp tab sits on about:newtab in a fresh throwaway. The first navigation
  // belongs there: no earlier site to isolate it from, and reopening would strand the tab
  // in a second, pointless throwaway.
  it("the first navigation from a new-tab page keeps its temporary", () => {
    expect(resolve(
      aNavigation("https://kottke.org/", { url: "about:newtab", container: aThrowaway }),
      aConfigOf(), deps,
    )).toEqual({ kind: "stay" });
  });

  it("the first navigation from about:home keeps its temporary", () => {
    expect(resolve(
      aNavigation("https://kottke.org/", { url: "about:home", container: aThrowaway }),
      aConfigOf(), deps,
    )).toEqual({ kind: "stay" });
  });

  it("a *permanent* container on a new-tab page is not affected", () => {
    expect(resolve(
      aNavigation("https://kottke.org/", { url: "about:newtab", container: theContainerNamed("Work") }, theContainerNamed("Work")),
      aConfigOf(), deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  // A link opened in a NEW tab has no page of its own, so `current` cannot answer the
  // continuity question — but the browser put it in the container of the page the click
  // came from, and that page can. Without this, "open in a new tab" answered differently
  // from clicking in place: a video opened from a YouTube search result landed in its own
  // throwaway, logged out.
  it("a link opened in a new tab keeps the throwaway it was clicked from, when same-site", () => {
    expect(resolve(
      aNavigationFromALinkOn({ url: "https://youtube.com/results", container: aThrowaway }, "https://youtube.com/watch?v=1"),
      aConfigOf(), deps,
    )).toEqual({ kind: "stay" });
  });

  it("a link opened in a new tab to another site still gets its own throwaway", () => {
    expect(resolve(
      aNavigationFromALinkOn({ url: "https://daringfireball.net/", container: aThrowaway }, "https://x.com/gruber"),
      aConfigOf(), deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  it("a link opened in a new tab keeps the throwaway across a group boundary", () => {
    const cfg = aConfigOf([], [{ match: ["google.com", "youtube.com"] }]);
    expect(resolve(
      aNavigationFromALinkOn({ url: "https://google.com/", container: aThrowaway }, "https://youtube.com/"),
      cfg, deps,
    )).toEqual({ kind: "stay" });
  });

  it("a link opened in a new tab from a PERMANENT container is isolated as before", () => {
    expect(resolve(
      aNavigationFromALinkOn({ url: "https://work.example/", container: theContainerNamed("Work") }, "https://work.example/wiki"),
      aConfigOf(), deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  it("open:Temporary from a permanent container isolates", () => {
    expect(resolve(
      aNavigation("https://pinterest.com/", { url: "https://work.example/", container: theContainerNamed("Work") }, theContainerNamed("Work")),
      aConfigOf([pinterestTemp]), deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });
});

// `inherit` carries a throwaway to the sign-in host, and leaving that host is the way back —
// an OAuth callback is a cross-site GET from the provider's page. Nothing records where the
// login started, so leaving a sign-in page keeps the throwaway wherever it goes.
describe("resolve — leaving a sign-in page in a throwaway", () => {
  const signIn = { url: "https://accounts.google.com/o/oauth2/auth", container: aThrowaway };

  it("keeps the throwaway for a site no rule names", () => {
    expect(resolve(aNavigation("https://cla.example/callback?code=c", signIn), aConfigOf([inheritGoogle]), deps))
      .toEqual({ kind: "stay" });
  });

  it("keeps it for an open: Temporary site too", () => {
    expect(resolve(aNavigation("https://pinterest.com/auth", signIn), aConfigOf([inheritGoogle, pinterestTemp]), deps))
      .toEqual({ kind: "stay" });
  });

  it("keeps it in a sign-in tab opened from the provider's page", () => {
    expect(resolve(aNavigationFromALinkOn(signIn, "https://cla.example/callback?code=c"), aConfigOf([inheritGoogle]), deps))
      .toEqual({ kind: "stay" });
  });

  it("does not hold a site a rule sends elsewhere", () => {
    expect(resolve(aNavigation("https://mail.google.com/", signIn), aConfigOf([inheritGoogle, gmail]), deps))
      .toEqual({ kind: "reopen", into: { kind: "permanent", name: "Gmail" } });
  });

  it("is a sign-in page only by an inherit rule", () => {
    const pinterestPage = { url: "https://pinterest.com/", container: aThrowaway };
    expect(resolve(aNavigation("https://imgur.com/", pinterestPage), aConfigOf([pinterestTemp]), deps))
      .toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  // In a named container an unmatched site is the session going somewhere nobody
  // configured; the throwaway has no such owner.
  it("does not apply in a named container", () => {
    const workSignIn = { url: signIn.url, container: theContainerNamed("Work") };
    expect(resolve(aNavigation("https://cla.example/callback", workSignIn, theContainerNamed("Work")), aConfigOf([inheritGoogle]), deps))
      .toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });
});

// A rule is enforcement, not a preference: `resolve` consults `matchRule` before the
// disposable path, so a matched host leaves its throwaway even when every continuity check
// says it could stay. These pin it, because swapping the two steps is a one-line change no
// other case notices.
describe("resolve — a rule outranks continuity", () => {
  it("a matched rule switches container within the same registrable domain", () => {
    // www.google.com and mail.google.com are one site by every continuity test there is,
    // and the Gmail rule must still take the hop out of the throwaway.
    expect(resolve(
      aNavigation("https://mail.google.com/", { url: "https://www.google.com/", container: aThrowaway }),
      aConfigOf([gmail]), deps,
    )).toEqual({ kind: "reopen", into: { kind: "permanent", name: "Gmail" } });
  });

  it("a group does not override an open rule", () => {
    // The same for groups: youtube.com and mail.google.com share a group and nothing else,
    // so the group is the only thing that could have said "stay".
    const cfg = aConfigOf([gmail], [{ match: ["google.com", "youtube.com"] }]);
    expect(resolve(
      aNavigation("https://mail.google.com/", { url: "https://youtube.com/", container: aThrowaway }),
      cfg, deps,
    )).toEqual({ kind: "reopen", into: { kind: "permanent", name: "Gmail" } });
  });
});

// A group says its hosts may share a session, and the session is usually in a NAMED
// container: Jira in `Work` linking to the Atlassian profile on `home.atlassian.com`. Before
// this, the group held only between throwaways, so that click landed in one, logged out.
describe("resolve — a group keeps an unmatched host in the named container it is leaving", () => {
  const atlassian = { match: ["atlassian.net", "atlassian.com"] };
  const jiraInWork = { url: "https://acme.atlassian.net/jira", container: theContainerNamed("Work") };

  it("a click in place stays in the named container", () => {
    expect(resolve(aNavigation("https://home.atlassian.com/people", jiraInWork, theContainerNamed("Work")), aConfigOf([], [atlassian]), deps))
      .toEqual({ kind: "stay" });
  });

  it("a link opened in a new tab stays in the container it inherited", () => {
    expect(resolve(aNavigationFromALinkOn(jiraInWork, "https://home.atlassian.com/people"), aConfigOf([], [atlassian]), deps))
      .toEqual({ kind: "stay" });
  });

  it("a host in a DIFFERENT group still gets a throwaway", () => {
    const cfg = aConfigOf([], [{ match: ["microsoft.com"] }, atlassian]);
    expect(resolve(aNavigation("https://microsoft.com/", jiraInWork, theContainerNamed("Work")), cfg, deps))
      .toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  // `open: Temporary` says the host must be in SOME throwaway. The group that lets YouTube
  // keep a Google login inside a throwaway must not carry YouTube into the Gmail container.
  it("an open:Temporary rule is not overridden by the group", () => {
    const youtubeTemp: Rule = { match: ["youtube.com"], action: { kind: "open", containers: ["Temporary"] } };
    const cfg = aConfigOf([youtubeTemp], [{ match: ["google.com", "youtube.com"] }]);
    expect(resolve(
      aNavigation("https://youtube.com/", { url: "https://www.google.com/", container: theContainerNamed("Gmail") }, theContainerNamed("Gmail")),
      cfg, deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  it("the default container is not a named one", () => {
    expect(resolve(
      aNavigation("https://home.atlassian.com/", { url: "https://acme.atlassian.net/", container: theDefaultContainer }),
      aConfigOf([], [atlassian]), deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });
});

describe("resolve — multi-open", () => {
  const withDefault: Rule = {
    match: ["trello.com"],
    action: { kind: "open", containers: ["Personal", "Work"], default: "Work" },
  };
  const noDefault: Rule = {
    match: ["figma.com"],
    action: { kind: "open", containers: ["Personal", "Work"] },
  };
  const tempDefault: Rule = {
    match: ["youtube.com"],
    action: { kind: "open", containers: ["Temporary", "Personal"], default: "Temporary" },
  };

  it("multi-open with default auto-opens the default", () => {
    expect(resolve(aNavigation("https://trello.com/"), aConfigOf([withDefault]), deps))
      .toEqual({ kind: "reopen", into: { kind: "permanent", name: "Work" } });
  });

  it("multi-open stays when already in an eligible container", () => {
    expect(resolve(
      aNavigation("https://figma.com/", { url: "https://figma.com/", container: theContainerNamed("Work") }),
      aConfigOf([noDefault]), deps,
    )).toEqual({ kind: "stay" });
  });

  it("multi-open without default shows a choice screen", () => {
    expect(resolve(aNavigation("https://figma.com/"), aConfigOf([noDefault]), deps))
      .toEqual({ kind: "choice", options: ["Personal", "Work"] });
  });

  it("multi-open default:Temporary takes the disposable path", () => {
    expect(resolve(
      aNavigation("https://youtube.com/", { url: "https://work.example/", container: theContainerNamed("Work") }, theContainerNamed("Work")),
      aConfigOf([tempDefault]), deps,
    )).toEqual({ kind: "reopen", into: { kind: "temporary" } });
  });

  it("multi-open default:Temporary honours group continuity (age gate)", () => {
    const cfg = aConfigOf([tempDefault], [{ match: ["google.com", "youtube.com"] }]);
    expect(resolve(
      aNavigation("https://youtube.com/", { url: "https://accounts.google.com/", container: aThrowaway }),
      cfg, deps,
    )).toEqual({ kind: "stay" });
  });
});

// `Temporary` in an `open:` list is an eligible place like any other, so a tab the user moved
// to a throwaway stays there while it is on this rule's site. Only then: a throwaway is also
// where every new tab starts, and those must still reach the default or the choice screen.
describe("resolve — a throwaway the rule allows, when it is not the default", () => {
  const video: Rule = {
    match: ["video.example", "clips.example"],
    action: { kind: "open", containers: ["Personal", "Temporary"], default: "Personal" },
  };
  const asks: Rule = { match: ["asks.example"], action: { kind: "open", containers: ["Personal", "Temporary"] } };
  const named: Rule = { match: ["named.example"], action: { kind: "open", containers: ["Personal", "Work"], default: "Work" } };
  const login: Rule = { match: ["login.example"], action: { kind: "inherit" } };
  const rules = [video, asks, named, login];
  const toPersonal = { kind: "reopen", into: { kind: "permanent", name: "Personal" } };
  const fromThrowawayOn = (from: string, to: string, groups: { match: string[] }[] = []) =>
    resolve(aNavigation(to, { url: from, container: aThrowaway }), aConfigOf(rules, groups), deps);

  it("stays for a click within the site, with a default or without one", () => {
    expect(fromThrowawayOn("https://video.example/", "https://video.example/w")).toEqual({ kind: "stay" });
    expect(fromThrowawayOn("https://asks.example/", "https://asks.example/w")).toEqual({ kind: "stay" });
  });

  it("stays for a link on the site opened in a new tab", () => {
    expect(resolve(
      aNavigationFromALinkOn({ url: "https://video.example/", container: aThrowaway }, "https://video.example/w"),
      aConfigOf(rules), deps,
    )).toEqual({ kind: "stay" });
  });

  it("stays on the way back from a sign-in the throwaway was brought to", () => {
    expect(fromThrowawayOn("https://login.example/", "https://video.example/")).toEqual({ kind: "stay" });
  });

  it("still opens the default from a new tab's throwaway, or one on another site", () => {
    expect(fromThrowawayOn("about:newtab", "https://video.example/")).toEqual(toPersonal);
    expect(fromThrowawayOn("https://other.example/", "https://video.example/")).toEqual(toPersonal);
    expect(fromThrowawayOn("https://clips.example/", "https://video.example/")).toEqual(toPersonal);
    expect(fromThrowawayOn("https://other.example/", "https://video.example/", [{ match: ["other.example", "video.example"] }]))
      .toEqual(toPersonal);
  });

  it("opens the default from a tab with no page and no opener", () => {
    expect(resolve(aNavigation("https://video.example/"), aConfigOf(rules), deps)).toEqual(toPersonal);
  });

  it("leaves a throwaway the rule does not list", () => {
    expect(fromThrowawayOn("https://named.example/", "https://named.example/w"))
      .toEqual({ kind: "reopen", into: { kind: "permanent", name: "Work" } });
  });
});

// A tab the browser opened FOR a click — a `target=_blank` link, or the popup window an
// Outlook re-sign-in throws — has no page of its own, so `current` is null. It is
// nonetheless already IN a container: Firefox puts it in the opener's. `inheritedFrom`
// says which, and every question of the form "is this tab already where the rule wants
// it?" has to read it, or the tab is treated as if it were nowhere.
//
// Reported for Outlook: the web app sits in a container, its sign-in popup asked which
// container to open in, and the answer was the one the popup was already in.
//
// The disposable path has read `inheritedFrom` since it was introduced (spec §4 step 7);
// these are the rest of the resolver catching up with it.
describe("resolve — a tab that inherited its container from the page that opened it", () => {
  const outlook: Rule = {
    match: ["outlook.example"],
    action: { kind: "open", containers: ["Haeger", "HSP"] },
  };
  const haegerPage = { url: "https://outlook.example/mail", container: theContainerNamed("Haeger") };

  it("multi-open stays when the container it inherited is an eligible one", () => {
    expect(resolve(
      aNavigationFromALinkOn(haegerPage, "https://outlook.example/auth"),
      aConfigOf([outlook]), deps,
    )).toEqual({ kind: "stay" });
  });

  it("multi-open still asks when the container it inherited is NOT eligible", () => {
    // The choice screen is the answer to "this tab is in none of them", and a popup from
    // an unrelated container is exactly that. Widening the first case to "a popup never
    // asks" would silence it here too.
    expect(resolve(
      aNavigationFromALinkOn(
        { url: "https://chat.example/", container: theContainerNamed("Chat") },
        "https://outlook.example/auth",
      ),
      aConfigOf([outlook]), deps,
    )).toEqual({ kind: "choice", options: ["Haeger", "HSP"] });
  });

  it("single open stays instead of reopening into the container it is already in", () => {
    expect(resolve(
      aNavigationFromALinkOn(
        { url: "https://mail.google.com/", container: theContainerNamed("Gmail") },
        "https://mail.google.com/compose",
      ),
      aConfigOf([gmail]), deps,
    )).toEqual({ kind: "stay" });
  });

  it("inherit stays in the container the opener's page is in", () => {
    // Without `inheritedFrom` this navigation has no initiator and no current, so
    // `inherit` fell through to the DEFAULT container — a sign-in popup routed out of the
    // session it belongs to.
    expect(resolve(
      aNavigationFromALinkOn(haegerPage, "https://accounts.google.com/signin"),
      aConfigOf([inheritGoogle]), deps,
    )).toEqual({ kind: "stay" });
  });
});
