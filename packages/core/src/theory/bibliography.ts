/**
 * Bibliography: standard texts a user can look up to check the maths behind each output.
 *
 * Details were checked against publisher and library listings (2026-12). Where listings
 * disagree, `note` says so. No ISBN is given unless it was confirmed.
 */
import type { BookId, BookRef } from './types';

export const BIBLIOGRAPHY: readonly BookRef[] = [
  {
    id: 'milliken-rcvd',
    kind: 'book',
    authors: ['William F. Milliken', 'Douglas L. Milliken'],
    title: 'Race Car Vehicle Dynamics',
    publisher: 'SAE International, Warrendale, PA',
    year: 1995,
    isbn: '978-1-56091-526-3',
    identifiers: [{ label: 'SAE product code', value: 'R-146' }],
    why: 'The standard reference for suspension geometry, wheel loads, ride and roll rates, and load transfer.',
    note: 'Some SAE catalogue entries date it December 1994; the authors and most listings give 1995.',
  },
  {
    id: 'gillespie-fvd',
    kind: 'book',
    authors: ['Thomas D. Gillespie'],
    title: 'Fundamentals of Vehicle Dynamics',
    publisher: 'SAE International, Warrendale, PA',
    year: 1992,
    identifiers: [
      { label: 'SAE product code', value: 'R-114' },
      { label: 'DOI', value: '10.4271/R-114' },
    ],
    why: 'Clear textbook treatment of ride frequencies, cornering load transfer, roll centers, anti-dive/anti-squat and steering geometry.',
    note: 'A Revised Edition was published by SAE in 2021 (product code R-506).',
  },
  {
    id: 'dixon-sgc',
    kind: 'book',
    authors: ['John C. Dixon'],
    title: 'Suspension Geometry and Computation',
    publisher: 'John Wiley & Sons, Chichester',
    year: 2009,
    isbn: '978-0-470-51021-6',
    why: 'Three-dimensional suspension geometry by computer: bump steer, roll steer, roll centers, pitch geometry and the coordinate geometry behind a hardpoint solver.',
  },
  {
    id: 'dixon-tsh',
    kind: 'book',
    authors: ['John C. Dixon'],
    title: 'Tires, Suspension and Handling',
    edition: '2nd edition',
    publisher: 'SAE International, Warrendale, PA',
    year: 1996,
    isbn: '978-1-56091-831-8',
    identifiers: [
      { label: 'ISBN-10', value: '1-56091-831-4' },
      { label: 'SAE product code', value: 'R-168' },
    ],
    why: 'Theory of cornering and handling, including roll stiffness, load transfer and suspension geometry effects.',
  },
  {
    id: 'staniforth-ccs',
    kind: 'book',
    authors: ['Allan Staniforth'],
    title: 'Competition Car Suspension',
    subtitle: 'A Practical Handbook',
    edition: '4th edition',
    publisher: 'J H Haynes & Co (Haynes Publishing)',
    year: 2006,
    isbn: '978-1-84425-328-9',
    why: 'Practical, low-maths explanations of roll centers, swing arms, anti-dive, bump steer and set-up.',
    note: 'Most listings give 2006 for the 4th edition; at least one gives 2010.',
  },
  {
    id: 'reimpell-chassis',
    kind: 'book',
    authors: ['Jörnsen Reimpell', 'Helmut Stoll', 'Jürgen W. Betzler'],
    title: 'The Automotive Chassis',
    subtitle: 'Engineering Principles',
    edition: '2nd edition',
    publisher: 'Butterworth-Heinemann, Oxford',
    year: 2001,
    isbn: '978-0-7506-5054-0',
    why: 'Production-car chassis engineering: wheel alignment terms (camber, toe, caster, kingpin inclination, scrub radius), steering kinematics and axle types.',
    note: 'Also distributed by SAE International under ISBN 978-0-7680-0657-5.',
  },
  {
    id: 'smith-ttw',
    kind: 'book',
    authors: ['Carroll Smith'],
    title: 'Tune to Win',
    subtitle: 'The Art and Science of Race Car Development and Tuning',
    publisher: 'Aero Publishers, Fallbrook, CA',
    year: 1978,
    isbn: '978-0-87938-071-7',
    why: 'Practical race-car tuning: roll centers, roll stiffness distribution, springs and anti-roll bars, and how they change balance.',
  },
  {
    id: 'sae-j670',
    kind: 'standard',
    authors: ['SAE International'],
    title: 'SAE J670 Vehicle Dynamics Terminology',
    publisher: 'SAE International, Warrendale, PA',
    year: 2008,
    identifiers: [
      { label: 'Revision', value: 'J670_200801' },
      { label: 'Current revision', value: 'J670_202206' },
    ],
    why: 'Definitions of the axis systems and of terms such as camber, toe, caster, kingpin inclination, roll center and anti-dive.',
    note: 'The January 2008 revision was reaffirmed and superseded by J670_202206; the definitions are unchanged in substance.',
  },
  {
    id: 'iso-8855',
    kind: 'standard',
    authors: ['International Organization for Standardization'],
    title: 'ISO 8855:2011 Road vehicles — Vehicle dynamics and road-holding ability — Vocabulary',
    edition: '2nd edition',
    publisher: 'ISO, Geneva',
    year: 2011,
    why: 'The ISO vehicle axis system (X forward, Y left, Z up) and vehicle-dynamics vocabulary.',
  },
  {
    id: 'nelder-mead-1965',
    kind: 'paper',
    authors: ['John A. Nelder', 'Roger Mead'],
    title: 'A simplex method for function minimization',
    journal: 'The Computer Journal, 7(4), 308–313',
    year: 1965,
    identifiers: [{ label: 'DOI', value: '10.1093/comjnl/7.4.308' }],
    why: 'The derivative-free simplex method used for local refinement.',
  },
  {
    id: 'levenberg-1944',
    kind: 'paper',
    authors: ['Kenneth Levenberg'],
    title: 'A method for the solution of certain non-linear problems in least squares',
    journal: 'Quarterly of Applied Mathematics, 2(2), 164–168',
    year: 1944,
    why: 'Origin of the damped least-squares step used by the Levenberg–Marquardt refinement.',
  },
  {
    id: 'marquardt-1963',
    kind: 'paper',
    authors: ['Donald W. Marquardt'],
    title: 'An algorithm for least-squares estimation of nonlinear parameters',
    journal: 'Journal of the Society for Industrial and Applied Mathematics, 11(2), 431–441',
    year: 1963,
    identifiers: [{ label: 'DOI', value: '10.1137/0111030' }],
    why: 'The Levenberg–Marquardt algorithm in its usual form.',
  },
  {
    id: 'hansen-ostermeier-2001',
    kind: 'paper',
    authors: ['Nikolaus Hansen', 'Andreas Ostermeier'],
    title: 'Completely derandomized self-adaptation in evolution strategies',
    journal: 'Evolutionary Computation, 9(2), 159–195',
    year: 2001,
    why: 'The CMA-ES algorithm used for the global geometry search.',
  },
  {
    id: 'hansen-cma-tutorial',
    kind: 'paper',
    authors: ['Nikolaus Hansen'],
    title: 'The CMA Evolution Strategy: A Tutorial',
    year: 2016,
    identifiers: [{ label: 'arXiv', value: '1604.00772' }],
    why: 'Readable derivation of every CMA-ES update rule and default parameter.',
  },
  {
    id: 'auger-hansen-ipop-2005',
    kind: 'paper',
    authors: ['Anne Auger', 'Nikolaus Hansen'],
    title: 'A restart CMA evolution strategy with increasing population size',
    journal: 'Proceedings of the IEEE Congress on Evolutionary Computation (CEC 2005)',
    year: 2005,
    why: 'IPOP restarts: rerun CMA-ES with a doubled population after it stalls.',
  },
  {
    id: 'deb-nsga2-2002',
    kind: 'paper',
    authors: ['Kalyanmoy Deb', 'Amrit Pratap', 'Sameer Agarwal', 'T. Meyarivan'],
    title: 'A fast and elitist multiobjective genetic algorithm: NSGA-II',
    journal: 'IEEE Transactions on Evolutionary Computation, 6(2), 182–197',
    year: 2002,
    identifiers: [{ label: 'DOI', value: '10.1109/4235.996017' }],
    why: 'Fast non-dominated sorting and crowding distance, used for the Pareto archive.',
  },
];

const BY_ID = new Map(BIBLIOGRAPHY.map((b) => [b.id, b]));

/** All references, in display order. */
export const bibliography = (): readonly BookRef[] => BIBLIOGRAPHY;

/** One reference by id. */
export const getBook = (id: BookId | string): BookRef | undefined => BY_ID.get(id as BookId);

/** "Milliken, W. F. and Milliken, D. L. (1995). Race Car Vehicle Dynamics. SAE ... ISBN ..." */
export function formatReference(b: BookRef): string {
  const authors = b.authors.join(', ');
  const title = b.subtitle ? `${b.title}: ${b.subtitle}` : b.title;
  const parts = [`${authors} (${b.year}). ${title}.`];
  if (b.edition) parts.push(`${b.edition}.`);
  if (b.journal) parts.push(`${b.journal}.`);
  if (b.publisher) parts.push(`${b.publisher}.`);
  if (b.isbn) parts.push(`ISBN ${b.isbn}.`);
  for (const i of b.identifiers ?? []) parts.push(`${i.label} ${i.value}.`);
  return parts.join(' ');
}
