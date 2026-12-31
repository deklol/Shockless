import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { depotDownloaderArgs, needsSteam, type SulekRelease } from '../src/sulek.js';

const release: SulekRelease = {
  variant: 'KeystoneWindows', version: '1148', release: '2026-10-10T23:56:25+00:00', environments: ['Sandbox'], files: [],
  steamBuilds: [{
    appId: 3809900, buildId: 25857417, branch: 'beta', release: '2026-10-10T23:56:25+00:00', branchPassword: 'habbokeystone',
    depots: [{ depotId: 3809901, manifestId: '7916602117542924773' }],
  }],
};

describe('sulek', () => {
  it('uses Steam only when a release has no mirrored files', () => {
    assert.equal(needsSteam(release), true);
    assert.equal(needsSteam({ ...release, files: [{ name: 'a.zip', size: 1, hash: '', url: 'https://cdn.sulek.dev/a.zip' }] }), false);
  });

  it('builds the same DepotDownloader command sulek shows', () => {
    const b = release.steamBuilds[0]!;
    assert.deepEqual(depotDownloaderArgs(b, b.depots[0]!, '/d', 'me'), [
      '-app', '3809900', '-depot', '3809901', '-manifest', '7916602117542924773', '-dir', '/d',
      '-branch', 'beta', '-branchpassword', 'habbokeystone', '-username', 'me', '-remember-password',
    ]);
  });
});
