# Housekeeping M10.0 — Ergebnisse
V1 · 2026-12-10 10:55:00

Je Schritt: getan / nichts zu tun / vom Nutzer entschieden. Vertrag: `2026-09-28-housekeeping-v2.md`. Lauf: Cloud-Session mit Remote Control auf TS-VENOM-1 (01.–10.12.2026).

## Vorab

- getan: VioletApp #25 und Framework #2 per `gh api` als gemergt belegt (30.11., 20:44 UTC). PR #21 offen, `dirty`.
- getan: Memory-Ordner gezählt: 17 .md (inkl. MEMORY.md), wie erwartet.

## Schritt 1 — Branch-/PR-Cleanup (vom Nutzer entschieden, 01.12.)

- PR #21 mit Kommentar „obsolet seit Framework v2 (M10.0)" geschlossen; Branch `worktree-m9.4-hooks-plugin` auf origin gelöscht (3 Commits nicht in main, laut Memory durch V2 überholt).
- `claude/project-thread-zdbilh` (Framework-V2) gelöscht, Inhalt per Squash f38838c in main. In VioletApp war er schon weg.
- Dashboard M9.4 und M10.3: `done`, Log „obsolet seit v2", Steps unverändert.
- Archiv-Tag 70fbec1: nicht nach GitHub (GH007), archiviert als Bundle auf TS-VENOM-1 (Pfad nicht dokumentiert).
- Nichts zu tun: `worktree-v2-bootstrap`, `worktree-framework-v2-ablation` (nur auf TS-NUC-1).
- Stand danach: beide Repos lokal und remote nur `main`, keine Tags, ein Worktree.

## Schritt 2 — Plugin-/MCP-Inventar

| Name | Version | Scope | Quelle gelesen |
|---|---|---|---|
| superpowers | 7.0.2 | user | ja (Abgleich 30.11.) |
| skill-agentic-loop-framework-V2 | 0.1.3 (user), project-Kopie noch registriert | user + project | ja (selbst geschrieben, 0.1.3-Diff gelesen) |
| context7 | d9e78ca5fbf5 | user | Plugin nur `.mcp.json`; Remote-Server nicht lesbar |
| general-settings | 0.1.0 | user | Code liegt vor (2 JS-Hooks), nicht von uns gelesen |
| claude-code-setup | 1.0.0 | user | nur Markdown, kein Code |
| claude-security | 0.13.1 | user | nein |
| product-management, cowork-plugin-management, pdf-viewer | 1.2.0 / 0.2.2 / 0.2.0 | synced | nein |

MCP: github, homey-bridge (nur per IP) verbunden; context7, HomeyPro2026 und 13 product-management-Server „Needs auth"; pdf-viewer „Failed".

- getan: V2 user-Scope auf 0.1.3 (CHANGELOG + Diff gelesen: Template-Zeile, `NO_EXECUTORS` in `ship.js`, Smoke-Test, README; +46/−5).
- offen (Nutzer): project-Kopie entfernen; der Classifier lehnte das Uninstall ab. v1-Plugin nicht installiert, nichts zu tun. Guard-Hooks-Test liegt bei Torsten.
- Kein Plugin deaktiviert (Nutzer: Quelle-nicht-gelesen nur als Inventarzeile führen).

## Schritt 3 — Memory

7 von 17 Dateien angepasst (framework-v2-decision, loop-dev-roadmap, m94-hooks-plugin-status, machine-setup-ts-venom-1, project-status, security-rotate-violet-credential, MEMORY.md), 10 unverändert, keine gelöscht. Credential-Scan ohne Treffer. Der Eintrag „V2 doppelt registriert behoben" wurde bewusst nicht gesetzt, weil die project-Kopie noch registriert ist.

## Schritt 4 — Retro + Ablation

- (a) nichts zu tun: keine Freigabedatei nach 2026-09-28.
- (b) getan: eine Zeile im Ablation-Log (Plattform, Superpowers 7.0.2: #24, #25, Plugin 0.1.3); `last ablation` auf 2026-12.
- (c) nichts zu tun: keine `versions.md`-Zeile nach 0.9.2.
- (d) vom Nutzer entschieden (10.12.): Routine bleibt aus, CLAUDE.md-Zeile auf den Ist-Stand; Wiederbelebung als Milestone **M10.7**. Die Routine selbst wurde nicht angefasst.
- (e) getan: Stand-Zeile der Inbox auf 2026-12-10; die drei Einträge „Neu (2026-09-21)" liegen bei Torsten.

## Schritt 5 — Handover

`2026-12-10-handover.md` angelegt.

## Verifiziert / angenommen

Verifiziert: PR-/Branch-Stand per `gh api`, Plugin-Liste und Memory-Datei-Stand aus dem Bericht der Geräte-Session, Datenblock parst (`node -e` mit `vm`).
Angenommen: Bundle des Archiv-Tags existiert; Branch `worktree-m9.4-hooks-plugin` war entbehrlich.
