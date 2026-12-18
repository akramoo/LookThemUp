// Synthetic SPARQL JSON results (fictional entities Q900001...).
const uri = (q: string) => ({ type: 'uri', value: `http://www.wikidata.org/entity/${q}` });
const lit = (v: string) => ({ type: 'literal', value: v });

export const ceoRows = {
  results: {
    bindings: [{ company: uri('Q900010'), person: uri('Q900001'), start: lit('2019-01-01T00:00:00Z'), country: uri('Q142') }],
  },
};

export const enrichRows = {
  results: {
    bindings: [
      { x: uri('Q900001'), xLabel: lit('Karim Exemple'), birth: lit('1980-03-12T00:00:00Z'), prec: lit('11'), isHuman: lit('true') },
      { x: uri('Q900010'), xLabel: lit('Exemple Logiciel'), siren: lit('900000001'), isHuman: lit('false') },
      { x: uri('Q142'), xLabel: lit('France'), iso: lit('FR'), isHuman: lit('false') },
    ],
  },
};

export const empty = { results: { bindings: [] } };
export const countryFR = { results: { bindings: [{ c: uri('Q142') }] } };
