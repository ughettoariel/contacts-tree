import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  decodeMetaMojibake,
  MAX_EXTRACTED_ENTRIES,
  MAX_EXTRACTED_ENTRY_BYTES,
  parseFacebookFriendsJson,
  parseInstagramFollowingJson,
  parseLinkedInConnectionsCsv,
  parseSocialExportBytes,
  parseXFollowingJs,
} from './exportParsers';

describe('social privacy export parsers', () => {
  it('parses Instagram following.json reading both title and string_list_data[0].value', () => {
    const rawJson = JSON.stringify({
      relationships_following: [
        {
          title: 'Sofía Méndez',
          string_list_data: [
            {
              href: 'https://www.instagram.com/_u/sofia_mendez',
              value: 'sofia_mendez',
              timestamp: 1730000000,
            },
          ],
        },
        {
          // 2025/2026 Meta export variant where handle lives only in title
          title: 'martin_rios',
          string_list_data: [
            {
              href: 'https://www.instagram.com/_u/martin_rios',
              timestamp: 1730000100,
            },
          ],
        },
        {
          // Unsafe javascript href must never survive URL sanitization
          title: 'lucia_ok',
          string_list_data: [
            {
              href: 'javascript:alert(1)',
              value: 'lucia_ok',
            },
          ],
        },
      ],
    });

    const result = parseInstagramFollowingJson(rawJson);
    expect(result.warnings).toEqual([]);
    expect(result.detectedPlatforms).toEqual(['instagram']);
    expect(result.profiles).toHaveLength(3);

    expect(result.profiles[0]).toMatchObject({
      platform: 'instagram',
      handle: 'sofia_mendez',
      displayName: 'Sofía Méndez',
      url: 'https://www.instagram.com/sofia_mendez',
    });
    expect(result.profiles[1]).toMatchObject({
      platform: 'instagram',
      handle: 'martin_rios',
      displayName: 'martin_rios',
      url: 'https://www.instagram.com/martin_rios',
    });
    expect(result.profiles[2].url).toBe('https://www.instagram.com/lucia_ok');
  });

  it('parses Facebook friends.json including Meta UTF-8 mojibake repair', () => {
    const rawJson = JSON.stringify({
      friends_v2: [
        {
          name: 'Mart\u00c3\u00adn R\u00c3\u00ados',
          timestamp: 1690000000,
        },
        {
          name: 'Julián Paz',
          url: 'https://www.facebook.com/julian.paz',
        },
        {
          name: 'Blocked Script',
          url: 'javascript:alert(1)',
        },
      ],
    });

    expect(decodeMetaMojibake('Sof\u00c3\u00ada')).toBe('Sofía');
    expect(decodeMetaMojibake('Sofía')).toBe('Sofía');

    const result = parseFacebookFriendsJson(rawJson);
    expect(result.detectedPlatforms).toEqual(['facebook']);
    expect(result.profiles).toHaveLength(3);
    expect(result.profiles[0]).toMatchObject({
      platform: 'facebook',
      displayName: 'Martín Ríos',
      handle: 'Martín Ríos',
    });
    expect(result.profiles[0].url).toMatch(/^https:\/\/www\.facebook\.com\/search\/people\/\?q=/);
    expect(result.profiles[1].url).toBe('https://www.facebook.com/julian.paz');
    expect(result.profiles[2].url).toMatch(/^https:\/\/www\.facebook\.com\/search\/people\/\?q=/);
  });

  it('parses LinkedIn Connections.csv in both 7-column legacy and 4-column formats with preamble', () => {
    const legacySevenColumnCsv = [
      'Notes:',
      '"When exporting your connection data, you may notice that some email addresses are missing."',
      '',
      'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
      'Paula,Gómez,https://www.linkedin.com/in/paula-gomez,paula@clinicanorte.ar,"Clínica Norte, S.A.",Directora médica,12 Oct 2025',
      'Bad,Link,javascript:alert(1),bad@example.com,Org,Role,13 Oct 2025',
    ].join('\r\n');

    const legacyResult = parseLinkedInConnectionsCsv(legacySevenColumnCsv);
    expect(legacyResult.warnings).toEqual([]);
    expect(legacyResult.detectedPlatforms).toEqual(['linkedin']);
    expect(legacyResult.profiles).toHaveLength(2);
    expect(legacyResult.profiles[0]).toMatchObject({
      platform: 'linkedin',
      handle: 'paula-gomez',
      displayName: 'Paula Gómez',
      url: 'https://www.linkedin.com/in/paula-gomez',
      email: 'paula@clinicanorte.ar',
      company: 'Clínica Norte, S.A.',
      position: 'Directora médica',
    });
    expect(legacyResult.profiles[1].url).toMatch(
      /^https:\/\/www\.linkedin\.com\/search\/results\/people\//,
    );

    const fourColumnCsv = [
      'First Name,Last Name,Company,Position',
      'Tomás,Herrera,Estudio Sur,Arquitecto',
    ].join('\n');

    const fourColResult = parseLinkedInConnectionsCsv(fourColumnCsv);
    expect(fourColResult.warnings).toEqual([]);
    expect(fourColResult.profiles).toHaveLength(1);
    expect(fourColResult.profiles[0]).toMatchObject({
      platform: 'linkedin',
      displayName: 'Tomás Herrera',
      company: 'Estudio Sur',
      position: 'Arquitecto',
    });
    expect(fourColResult.profiles[0].url).toMatch(/^https:\/\/www\.linkedin\.com\//);
  });

  it('parses X following.js by stripping window.YTD.following.part0 without eval', () => {
    const rawJs = `window.YTD.following.part0 = [
      {
        "following": {
          "accountId": "987654321",
          "userLink": "https://twitter.com/intent/user?user_id=987654321"
        }
      },
      {
        "following": {
          "accountId": "12345",
          "userLink": "https://x.com/tomas_herrera",
          "name": "Tomás Herrera"
        }
      },
      {
        "following": {
          "accountId": "55555",
          "userLink": "javascript:alert(1)"
        }
      }
    ];`;

    const result = parseXFollowingJs(rawJs);
    expect(result.warnings).toEqual([]);
    expect(result.detectedPlatforms).toEqual(['x']);
    expect(result.profiles).toHaveLength(3);
    expect(result.profiles[0]).toMatchObject({
      platform: 'x',
      handle: 'id:987654321',
      url: 'https://twitter.com/intent/user?user_id=987654321',
    });
    expect(result.profiles[1]).toMatchObject({
      platform: 'x',
      handle: 'tomas_herrera',
      displayName: 'Tomás Herrera',
      url: 'https://x.com/tomas_herrera',
    });
    expect(result.profiles[2].url).toBe('https://x.com/i/user/55555');
  });

  it('extracts official export files locally from a .zip archive while skipping unrelated media', () => {
    const zipBytes = zipSync({
      'connections/followers_and_following/following.json': strToU8(
        JSON.stringify({
          relationships_following: [
            {
              title: 'sofia_mendez',
              string_list_data: [{ href: 'https://www.instagram.com/_u/sofia_mendez' }],
            },
          ],
        }),
      ),
      'friends_and_followers/friends.json': strToU8(
        JSON.stringify({
          friends_v2: [{ name: 'Martín Ríos', timestamp: 1700000000 }],
        }),
      ),
      'Connections.csv': strToU8('First Name,Last Name,Company,Position\nPaula,Gómez,Clínica Norte,Médica'),
      'data/following.js': strToU8(
        'window.YTD.following.part0 = [{"following":{"accountId":"777","userLink":"https://x.com/julianpaz"}}]',
      ),
      'media/large-photo.jpg': new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    });

    const result = parseSocialExportBytes('social-exports.zip', zipBytes);
    expect(result.warnings).toEqual([]);
    expect(result.profiles).toHaveLength(4);
    expect(new Set(result.detectedPlatforms)).toEqual(
      new Set(['instagram', 'facebook', 'linkedin', 'x']),
    );
  });

  it('returns clear Spanish warnings for malformed JSON, CSV, JS, and corrupt ZIP files', () => {
    expect(parseInstagramFollowingJson('{bad-json').warnings[0]).toMatch(/dañado|incompleto/i);
    expect(parseFacebookFriendsJson('{"unexpected":[]}').warnings[0]).toMatch(/friends_v2/i);
    expect(parseLinkedInConnectionsCsv('ColA,ColB\n1,2').warnings[0]).toMatch(/First Name/i);
    expect(parseXFollowingJs('window.YTD.following.part0 = not_json').warnings[0]).toMatch(
      /following\.js/i,
    );

    const corruptZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02]);
    expect(parseSocialExportBytes('broken.zip', corruptZip).warnings[0]).toMatch(/ZIP/i);
  });

  it('handles Instagram empty title, Meta mojibake, credentialed hrefs, and Facebook legacy/invalid entries', () => {
    const instagramRaw = JSON.stringify({
      relationships_following: [
        {
          title: '',
          string_list_data: [
            {
              href: 'http://www.instagram.com/solo_valor',
              value: 'solo_valor',
            },
          ],
        },
        {
          title: 'Sof\u00c3\u00ada M\u00c3\u00a9ndez',
          string_list_data: [
            {
              href: 'https://user:pass@www.instagram.com/sofia_ok',
              value: 'sofia_ok',
            },
          ],
        },
        null,
      ],
    });

    const igResult = parseInstagramFollowingJson(`\uFEFF${instagramRaw}`);
    expect(igResult.profiles).toHaveLength(2);
    expect(igResult.profiles[0]).toMatchObject({
      handle: 'solo_valor',
      displayName: 'solo_valor',
      url: 'https://www.instagram.com/solo_valor',
    });
    expect(igResult.profiles[1]).toMatchObject({
      handle: 'sofia_ok',
      displayName: 'Sofía Méndez',
      url: 'https://www.instagram.com/sofia_ok',
    });
    expect(igResult.warnings).toHaveLength(1);

    const fbRaw = JSON.stringify({
      friends: [
        { name: 'Ana \u00f0\u009f\u0098\u0080' },
        { name: '' },
      ],
    });
    const fbResult = parseFacebookFriendsJson(fbRaw);
    expect(fbResult.profiles).toHaveLength(1);
    expect(fbResult.profiles[0].displayName).toBe('Ana 😀');
    expect(fbResult.warnings[0]).toMatch(/omitieron 1 registros/i);
  });

  it('handles LinkedIn escaped quotes, multiline fields, Spanish headers, deleted-account rows, and X part1 edge cases', () => {
    const spanishCsv = [
      '\uFEFFNombre,Apellidos,URL,Dirección de correo electrónico,Empresa,Cargo,Conectado el',
      'Ana,"De la ""Cruz""",https://www.linkedin.com/in/ana-cruz,ana@ejemplo.ar,"Estudio\nNorte",Socia,01 Oct 2025',
      ',,,,,,02 Oct 2025',
    ].join('\n');

    const linkedInResult = parseLinkedInConnectionsCsv(spanishCsv);
    expect(linkedInResult.profiles).toHaveLength(1);
    expect(linkedInResult.profiles[0]).toMatchObject({
      handle: 'ana-cruz',
      displayName: 'Ana De la "Cruz"',
      company: 'Estudio\nNorte',
      position: 'Socia',
      email: 'ana@ejemplo.ar',
    });
    expect(linkedInResult.warnings[0]).toMatch(/omitieron 1 filas/i);

    const xPart1 = `window.YTD.following.part1 = [
      { "following": { "accountId": "111", "screenName": "@sofia_dev" } },
      { "following": { "accountId": "../evil", "userLink": "javascript:alert(1)" } }
    ];`;
    const xResult = parseXFollowingJs(xPart1);
    expect(xResult.profiles).toHaveLength(2);
    expect(xResult.profiles[0]).toMatchObject({
      handle: 'sofia_dev',
      url: 'https://x.com/sofia_dev',
    });
    expect(xResult.profiles[1].url).toBe('');
    expect(parseXFollowingJs('window.YTD.following.part0 = {"not":"array"}').warnings[0]).toMatch(
      /lista válida/i,
    );
  });

  it('enforces ZIP bomb entry size limits, entry count limits, and warns on empty or unrelated archives', () => {
    expect(parseSocialExportBytes('empty.json', new Uint8Array()).warnings[0]).toMatch(/vacío/i);

    const unrelatedZip = zipSync({
      'notes/readme.txt': strToU8('hola'),
    });
    expect(parseSocialExportBytes('unrelated.zip', unrelatedZip).warnings[0]).toMatch(
      /No se encontró/i,
    );

    // Highly compressible payload exceeding MAX_EXTRACTED_ENTRY_BYTES (ZIP bomb simulation)
    const oversizedPayload = new Uint8Array(MAX_EXTRACTED_ENTRY_BYTES + 1024);
    oversizedPayload.fill(0x20);
    const bombZip = zipSync({
      'connections/following.json': oversizedPayload,
    });
    expect(bombZip.byteLength).toBeLessThan(100_000);

    const bombResult = parseSocialExportBytes('bomb.zip', bombZip);
    expect(bombResult.profiles).toEqual([]);
    expect(bombResult.warnings[0]).toMatch(/límite seguro de tamaño/i);

    const manyEntries: Record<string, Uint8Array> = {};
    for (let index = 0; index < MAX_EXTRACTED_ENTRIES + 2; index += 1) {
      manyEntries[`dir${index}/following.json`] = strToU8(
        JSON.stringify({
          relationships_following: [
            {
              title: `user_${index}`,
              string_list_data: [{ href: `https://www.instagram.com/_u/user_${index}` }],
            },
          ],
        }),
      );
    }
    const manyEntriesZip = zipSync(manyEntries);
    const manyResult = parseSocialExportBytes('many.zip', manyEntriesZip);
    expect(manyResult.profiles).toHaveLength(MAX_EXTRACTED_ENTRIES);
    expect(manyResult.warnings.some((warning) => /límite de extracción segura/i.test(warning))).toBe(
      true,
    );
  });
});
