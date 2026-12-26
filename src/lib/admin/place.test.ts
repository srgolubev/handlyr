import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillPlace, placeFromJobber, samePlace, tidyPlace, type Place } from './place';

const place = (extra: Partial<Place> = {}): Place => ({ street: '5 Example St', apt: '', city: 'Brooklyn', state: 'NY', zip: '11201', ...extra });
const NOWHERE: Place = { street: '', apt: '', city: '', state: '', zip: '' };

test('an untidy card from Jobber becomes a clean address', () => {
  const card = { street1: ' 5 Example St ', street2: 'Brooklyn', city: 'Brooklyn', province: 'New York', postalCode: '11201' };
  assert.deepEqual(placeFromJobber(card), place());
  assert.deepEqual(placeFromJobber({ ...card, city: 'New York' }), place({ city: 'New York' })); // a borough is no apartment either
  assert.deepEqual(placeFromJobber({ ...card, street2: 'Apt 2' }), place({ apt: 'Apt 2' }));
  assert.deepEqual(placeFromJobber({ street1: null, street2: null, city: null, province: null, postalCode: null }), NOWHERE);
});

test('states are written in two letters', () => {
  const states = { 'New York': 'NY', 'new jersey': 'NJ', 'District of Columbia': 'DC', 'N.Y.': 'NY', ny: 'NY', 'West Virginia': 'WV', Virginia: 'VA', Elsewhere: 'Elsewhere', '': '' };
  for (const [written, state] of Object.entries(states)) assert.equal(tidyPlace(place({ state: written })).state, state);
});

test('an apartment at the end of the street is taken off, a street stays whole', () => {
  const split = (street: string, apt = '') => { const p = tidyPlace(place({ street, apt })); return [p.street, p.apt]; };
  assert.deepEqual(split('5 Example St Apt 2'), ['5 Example St', 'Apt 2']);
  assert.deepEqual(split('5 Example St, #2B'), ['5 Example St', '#2B']);
  assert.deepEqual(split('5 Example St, 2B'), ['5 Example St', '2B']);
  assert.deepEqual(split('5 Example St unit 4'), ['5 Example St', 'unit 4']);
  assert.deepEqual(split('5 Example St Apt 2', '2'), ['5 Example St', '2']); // said twice
  assert.deepEqual(split('5 Example St Apt 2', 'Brooklyn'), ['5 Example St', 'Apt 2']);
  assert.deepEqual(split('5 Example St Apt 2', 'Floor 3'), ['5 Example St Apt 2', 'Floor 3']); // nothing is lost
  for (const street of ['5 Example St', '5 East 7th Street', '12-34 56th Ave', '5 Avenue B', '100 Unit Street']) assert.deepEqual(split(street), [street, '']);
});

test('the same address in other words is the same, another apartment is not', () => {
  const same = (extra: Partial<Place>, other: Partial<Place> = {}) => samePlace(place(extra), place(other));
  assert.ok(same({ street: '5 Example Street Apt. 2', apt: 'Brooklyn', state: 'New York', zip: '11201-0001' }, { apt: '#2' }));
  assert.ok(same({ city: 'New York' }));
  assert.ok(!same({ apt: '2' }));
  assert.ok(!same({ apt: '2' }, { apt: '3' }));
  assert.ok(!same({ street: '7 Example St' }));
  assert.ok(!same({ zip: '11205' }));
});

test('what the customer said is completed only from an address that agrees', () => {
  const said = { ...NOWHERE, street: '5 Example Street' };
  assert.deepEqual(fillPlace(said, [place({ apt: 'Apt 2' })]), place({ street: '5 Example Street', apt: 'Apt 2' }));
  assert.deepEqual(fillPlace(said, [place({ street: '7 Other St' })]), said);
  assert.deepEqual(fillPlace({ ...said, zip: '11375' }, [place()]), { ...said, zip: '11375' });
  assert.deepEqual(fillPlace({ ...said, city: 'New York', zip: '11201' }, [place()]), place({ street: '5 Example Street', city: 'New York' }));
  // Two apartments in one house: which one is not known.
  assert.deepEqual(fillPlace(said, [place({ apt: '2' }), place({ apt: '3' })]), place({ street: '5 Example Street' }));
});

test('without a street the only address is used, unless it contradicts, and several are a choice', () => {
  assert.deepEqual(fillPlace(NOWHERE, [place()]), place());
  assert.deepEqual(fillPlace({ ...NOWHERE, zip: '11375' }, [place()]), { ...NOWHERE, zip: '11375' });
  assert.deepEqual(fillPlace(NOWHERE, [place(), place({ street: '7 Other St' })]), NOWHERE);
  assert.deepEqual(fillPlace(NOWHERE, []), NOWHERE);
});

test('without a ZIP code the city and state decide', () => {
  const same = (extra: Partial<Place>, other: Partial<Place> = {}) => samePlace(place(extra), place(other));
  const jersey = { state: 'NJ', zip: '' };
  assert.ok(same({ zip: '' }));
  assert.ok(same({ zip: '', state: 'New York' }, { zip: '' }));
  assert.ok(!same({ ...jersey, city: 'Hoboken' }, { ...jersey, city: 'Newark' }));
  assert.ok(!same({ ...jersey, city: 'Hoboken' }, { state: 'NJ', city: 'Newark', zip: '07102' }));
  assert.ok(!same({ zip: '', state: 'NJ' }));
  assert.ok(!same({ zip: '', city: '' }));
});

test('apartments, floors and road numbers in other words are the same', () => {
  const same = (extra: Partial<Place>, other: Partial<Place> = {}) => samePlace(place(extra), place(other));
  assert.ok(same({ apt: 'Apt 2 B' }, { apt: '2B' }));
  assert.ok(same({ street: '5 Example St Apt 2 B' }, { apt: '#2b' }));
  assert.ok(same({ apt: 'Fl 2' }, { apt: '2nd Floor' }));
  assert.ok(same({ street: '5 Example St, 2nd Floor' }, { apt: 'Floor 2' }));
  assert.ok(!same({ apt: 'Fl 2' }, { apt: 'Apt 2' }));
  assert.ok(!same({ apt: 'Fl 2' }, { apt: '3rd Floor' }));
  assert.ok(same({ street: '100 Highway #9' }, { street: '100 Hwy 9' }));
  assert.ok(same({ street: '100 Highway #9 Apt 2' }, { street: '100 Highway 9', apt: '2' }));
  assert.ok(!same({ street: '100 Highway #9' }, { street: '100 Highway', apt: '9' }));
  assert.equal(tidyPlace(place({ street: '100 Highway #9' })).street, '100 Highway #9');
});
