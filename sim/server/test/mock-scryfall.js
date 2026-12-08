// Tiny Scryfall stand-in for tests: every card is a 2-mana creature unless named like a land.
const http = require('http');
const IMG = process.env.MOCK_IMG || 'http://127.0.0.1:0/img.jpg';
function card(name) {
  const land = /forest|island|swamp|mountain|plains|land|tower|temple|fountain|orchard/i.test(name);
  const dfc = name.includes(' // ');
  return {
    name, layout: dfc ? (/fire/i.test(name) ? 'split' : 'transform') : 'normal', type_line: land ? 'Basic Land — Forest' : (/sol ring|signet/i.test(name) ? 'Artifact' : 'Creature — Elf'),
    mana_cost: land ? '' : '{1}{G}', cmc: land ? 0 : 2, oracle_text: '', colors: [], color_identity: ['G'], power: '2', toughness: '2', set: 'tst', collector_number: '1',
    image_uris: dfc ? undefined : { normal: IMG + '?' + encodeURIComponent(name), small: IMG },
    card_faces: dfc ? name.split(' // ').map(n => ({ name: n, type_line: 'Creature', image_uris: { normal: IMG + '?' + encodeURIComponent(n), small: IMG } })) : undefined
  };
}
module.exports = function start(port) {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      let body = '';
      req.on('data', d => (body += d));
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url.startsWith('/cards/collection')) {
          const ids = JSON.parse(body).identifiers;
          const nf = ids.filter(i => /notacard/i.test(i.name));
          return res.end(JSON.stringify({ data: ids.filter(i => !nf.includes(i)).map(i => card(i.name)), not_found: nf }));
        }
        if (req.url.startsWith('/cards/named')) { res.statusCode = 404; return res.end('{}'); }
        if (req.url.startsWith('/cards/search')) return res.end(JSON.stringify({ data: [{ ...card('Saproling'), layout: 'token', type_line: 'Token Creature — Saproling', power: '1', toughness: '1' }] }));
        res.statusCode = 404; res.end('{}');
      });
    });
    s.listen(port, () => ok(s));
  });
};
