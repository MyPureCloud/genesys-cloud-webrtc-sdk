import { execSync as Child } from 'child_process';
import FS from 'fs';

const { fileNames, version, versionDir, majorVersionDir } = require('../webpack.config');
const bundleFileNames: string[] = Object.values(fileNames);

function fileReplace (fileName: string, placeholder: string, value: string) {
  const originalFile = FS.readFileSync(fileName).toString();
  FS.writeFileSync(fileName, originalFile.replace(placeholder, value));
}

/* build commonjs and esModules using tsc */
Child('npm run build:cjs');
Child('npm run build:es');
/* build bundled esModules */
Child('npm run build:rollup');
/* build the bundled cdn version via webpack */
Child('npm run build:cdn');

/* embed package version into CJS and ES modules */
const filesToInjectVersion = [
  'dist/cjs/client.d.ts',
  'dist/cjs/client.js',
  'dist/es/client.d.ts',
  'dist/es/client.js',
  'dist/es/index.bundle.js'
].concat(bundleFileNames.map(file => `${versionDir}/${file}`));

console.log('Files to inject version into', { filesToInjectVersion, version });
filesToInjectVersion.forEach(file => {
  fileReplace(file, '__GENESYS_CLOUD_WEBRTC_SDK_VERSION__', version);
  console.log(`  Replaced version (${version}) in "${file}"`);
});

/* after we have copied over the version, we can bundle using webpack */
const cdnFilesWithPath: string[] = [];

/* copy over bundled files to non-bundled file names – for backward compat */
bundleFileNames.forEach(filename => {
  const fromFile = `${versionDir}/${filename}`;
  if (!FS.existsSync(fromFile)) {
    return console.warn(`File did not exist. not able to copy it over: "${fromFile}"`);
  }

  const toFile = fromFile.replace('.bundle', '');
  console.log('Copying bundle file to non-bundle name', { fromFile, __toFile: toFile });
  Child(`cp ${fromFile} ${toFile}`);
  cdnFilesWithPath.push(fromFile);
  cdnFilesWithPath.push(toFile);
});

/* the cdn bundles resolve wasm relative to their own script url, so it has to travel with them */
FS.readdirSync(versionDir)
  .filter(filename => filename.endsWith('.wasm'))
  .forEach(filename => cdnFilesWithPath.push(`${versionDir}/${filename}`));

/*
  mirror everything webpack emitted, not just the named bundles: the cdn bundles load their
  code-split chunks (e.g. jabra) relative to their own script url, so v<major> needs them too
*/
console.log(`Copying ${versionDir} to ${majorVersionDir}`);
FS.cpSync(versionDir, majorVersionDir, { recursive: true });

/* copy to our root directory */
cdnFilesWithPath.forEach(fromFile => {
  if (!FS.existsSync(fromFile)) {
    return console.warn(`File did not exist. not able to copy it over: "${fromFile}"`);
  }

  /*
    for backwards compat for apps that load from:
    node_modules/genesys-cloud-webrtc-sdk/dist/genesys-cloud-webrtc-sdk.js
  */
  const toRootDistFile = fromFile.replace(versionDir, 'dist/');
  console.log(`Copying ${version} file to dist/`, { fromFile, __toFile: toRootDistFile });
  Child(`cp ${fromFile} ${toRootDistFile}`);
});
