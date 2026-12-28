const fs = require("node:fs/promises");
const path = require("node:path");

const KEEP_LOCALES = new Set(["en.lproj", "pl.lproj"]);

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") {
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  const frameworkResources = path.join(
    context.appOutDir,
    `${appName}.app`,
    "Contents",
    "Frameworks",
    "Electron Framework.framework",
    "Versions",
    "A",
    "Resources"
  );

  let entries;
  try {
    entries = await fs.readdir(frameworkResources);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return;
    }
    throw err;
  }

  await Promise.all(
    entries
      .filter((entry) => entry.endsWith(".lproj") && !KEEP_LOCALES.has(entry))
      .map((entry) =>
        fs.rm(path.join(frameworkResources, entry), { recursive: true, force: true })
      )
  );
};
