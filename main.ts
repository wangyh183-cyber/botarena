/*
 * BotArena entrypoint (Node 22, standard library plus the vendored
 * make.fun game library in vendor/makefun-game.ts, copied byte for byte
 * from the official kit starter).
 *
 * The grader runs this file with the repository read-only and /output
 * writable. It copies the static app (game/, index.html at its root) and
 * the four screenshots into /output, then writes /output/dossier.json
 * with buildDossier, exactly as the kit requires: the gate rebuilds the
 * dossier with the same library and compares it byte for byte.
 *
 * Local dry run:  MAKEFUN_OUTPUT_DIR=/tmp/botarena-out node main.ts
 * (a first CLI argument also overrides the output directory).
 */
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier, type DossierCaps } from "./vendor/makefun-game.ts";

const root: string = dirname(fileURLToPath(import.meta.url));
const outputDir: string =
  process.argv[2] ?? process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// The caps the kit's starter passes for this competition: the dossier's
// source text is capped at 160 KiB, screenshots at 4 files of 256 KiB,
// and game/ at 993 entries / 48 MiB / 1000-byte paths.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function main(): void {
  const gameSrc = join(root, "game");
  const shotsSrc = join(root, "screenshots");
  if (!existsSync(join(gameSrc, "index.html"))) {
    throw new Error(
      `game/index.html not found next to main.ts (looked in ${gameSrc})`,
    );
  }
  if (!existsSync(shotsSrc)) {
    throw new Error(`screenshots/ not found next to main.ts (${shotsSrc})`);
  }

  mkdirSync(outputDir, { recursive: true });
  cpSync(gameSrc, join(outputDir, "game"), { recursive: true });
  mkdirSync(join(outputDir, "screenshots"), { recursive: true });
  cpSync(shotsSrc, join(outputDir, "screenshots"), { recursive: true });

  // buildDossier reads game/ and screenshots/ back from the output
  // directory and returns the canonical dossier bytes.
  writeFileSync(join(outputDir, "dossier.json"), buildDossier(outputDir, caps));
  console.log(
    `BotArena written to ${outputDir} (game/, screenshots/, dossier.json)`,
  );
}

main();
