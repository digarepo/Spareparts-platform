/**
 * Genuine-looking demonstration catalog data for local development review.
 *
 * @remarks
 * - Every row is synthetic but domain-plausible: real aftermarket brands,
 *   realistic part numbering, ETB price bands observed in the Ethiopian
 *   market, and fitment limited to the six seeded reference vehicles.
 * - Nothing here is commercial history; the seed writes carry explicit
 *   development attribution.
 */

export interface VehicleRef {
  id: string;
  make: string;
  model: string;
  generation: string;
  yearStart: number;
  yearEnd: number | null;
}

/** Mirrors the fixture reference vehicles (ids are the deterministic fixture ids). */
export const demoVehicles: VehicleRef[] = [
  {
    id: '01K00000000000000000000041',
    make: 'Toyota',
    model: 'Corolla',
    generation: 'E140',
    yearStart: 2006,
    yearEnd: 2013,
  },
  {
    id: '01K00000000000000000000042',
    make: 'Toyota',
    model: 'Corolla',
    generation: 'E170',
    yearStart: 2013,
    yearEnd: 2019,
  },
  {
    id: '01K00000000000000000000043',
    make: 'Toyota',
    model: 'Hilux',
    generation: 'AN120',
    yearStart: 2015,
    yearEnd: null,
  },
  {
    id: '01K00000000000000000000044',
    make: 'Nissan',
    model: 'Patrol',
    generation: 'Y61',
    yearStart: 1997,
    yearEnd: 2010,
  },
  {
    id: '01K00000000000000000000045',
    make: 'Hyundai',
    model: 'Tucson',
    generation: 'TL',
    yearStart: 2015,
    yearEnd: 2020,
  },
  {
    id: '01K00000000000000000000046',
    make: 'Suzuki',
    model: 'Jimny',
    generation: 'JB74',
    yearStart: 2018,
    yearEnd: null,
  },
];

const COROLLA_E140 = demoVehicles[0]!.id;
const COROLLA_E170 = demoVehicles[1]!.id;
const HILUX = demoVehicles[2]!.id;
const PATROL = demoVehicles[3]!.id;
const TUCSON = demoVehicles[4]!.id;
const JIMNY = demoVehicles[5]!.id;

export type ImageShape =
  | 'pads'
  | 'disc'
  | 'filter'
  | 'canister'
  | 'plug'
  | 'coil'
  | 'shock'
  | 'arm'
  | 'belt'
  | 'pump'
  | 'radiator'
  | 'alternator'
  | 'bulb'
  | 'lamp'
  | 'bearing'
  | 'joint'
  | 'blade'
  | 'sensor'
  | 'gasket'
  | 'battery'
  | 'hose'
  | 'mirror';

export interface PartArchetype {
  category: string;
  /** Displayed part type, e.g. "Front Brake Pad Set". */
  partType: string;
  brands: string[];
  /** Reference part-number patterns; `{b}` is a brand letter code, digits are randomized. */
  skuPattern: string;
  priceBand: [number, number];
  stockBand: [number, number];
  /** Vehicles this part is compatible with; empty means universal-fit declared per vehicle anyway. */
  vehicles: string[];
  shape: ImageShape;
  /** Spec lines rendered into the description. */
  specs: string[];
}

export const partArchetypes: PartArchetype[] = [
  // ---- Braking ----
  {
    category: 'Braking',
    partType: 'Front Brake Pad Set',
    brands: ['Brembo', 'Akebono', 'Bosch'],
    skuPattern: 'P830{b}####',
    priceBand: [1800, 4200],
    stockBand: [4, 30],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'pads',
    specs: [
      'Ceramic compound with shim kit',
      'OE fitment for Corolla axial calipers',
      'Includes wear indicators',
    ],
  },
  {
    category: 'Braking',
    partType: 'Front Brake Pad Set',
    brands: ['Brembo', 'Aisin', 'Advics'],
    skuPattern: 'P460{b}####',
    priceBand: [2600, 5800],
    stockBand: [3, 18],
    vehicles: [HILUX],
    shape: 'pads',
    specs: [
      'Semi-metallic heavy-duty compound',
      'Rated for loaded truck braking',
      'Anti-squeal shims included',
    ],
  },
  {
    category: 'Braking',
    partType: 'Rear Brake Pad Set',
    brands: ['Akebono', 'Bosch', 'TRW'],
    skuPattern: 'P831{b}####',
    priceBand: [1400, 3200],
    stockBand: [5, 26],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'pads',
    specs: [
      'Low-dust ceramic formulation',
      'Direct OE replacement',
      'Chamfered edges for quiet bedding',
    ],
  },
  {
    category: 'Braking',
    partType: 'Front Brake Pad Set',
    brands: ['Brembo', 'Hitachi'],
    skuPattern: 'P290{b}####',
    priceBand: [2400, 5200],
    stockBand: [2, 14],
    vehicles: [PATROL],
    shape: 'pads',
    specs: [
      'Heavy-duty compound for body-on-frame 4x4',
      'High thermal stability',
      'Fits twin-piston front calipers',
    ],
  },
  {
    category: 'Braking',
    partType: 'Front Brake Pad Set',
    brands: ['Bosch', 'TRW', 'Mando'],
    skuPattern: 'P540{b}####',
    priceBand: [1700, 3900],
    stockBand: [4, 22],
    vehicles: [TUCSON],
    shape: 'pads',
    specs: ['OE-quality friction material', 'Includes hardware kit', 'ECE R90 certified'],
  },
  {
    category: 'Braking',
    partType: 'Front Brake Pad Set',
    brands: ['Akebono', 'Bosch'],
    skuPattern: 'P660{b}####',
    priceBand: [1500, 3400],
    stockBand: [3, 16],
    vehicles: [JIMNY],
    shape: 'pads',
    specs: ['Compact SUV fitment', 'Low-noise ceramic compound', 'Shim kit included'],
  },
  {
    category: 'Braking',
    partType: 'Front Brake Disc Rotor',
    brands: ['Brembo', 'Bosch'],
    skuPattern: 'D097{b}####',
    priceBand: [2800, 6500],
    stockBand: [2, 12],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'disc',
    specs: [
      'Ventilated cast-iron rotor',
      'Anti-corrosion coated hat',
      'Machined to OE runout tolerance',
    ],
  },
  {
    category: 'Braking',
    partType: 'Front Brake Disc Rotor',
    brands: ['Brembo', 'Aisin'],
    skuPattern: 'D455{b}####',
    priceBand: [4200, 8900],
    stockBand: [2, 10],
    vehicles: [HILUX],
    shape: 'disc',
    specs: [
      'High-carbon ventilated rotor',
      'Rated for heavy payloads',
      'Balanced for smooth pedal feel',
    ],
  },
  {
    category: 'Braking',
    partType: 'Rear Brake Shoe Set',
    brands: ['Bosch', 'Aisin'],
    skuPattern: 'S610{b}####',
    priceBand: [1100, 2600],
    stockBand: [4, 20],
    vehicles: [HILUX],
    shape: 'pads',
    specs: [
      'Bonded lining for drum rear axle',
      'Includes return spring kit',
      'OE diameter and width',
    ],
  },

  // ---- Filters ----
  {
    category: 'Filters',
    partType: 'Engine Oil Filter',
    brands: ['Mann', 'Bosch', 'Denso'],
    skuPattern: 'W67{b}###',
    priceBand: [350, 850],
    stockBand: [10, 60],
    vehicles: [COROLLA_E140, COROLLA_E170, JIMNY],
    shape: 'canister',
    specs: [
      'Spin-on canister with anti-drainback valve',
      'OE thread and gasket dimensions',
      'High-efficiency cellulose media',
    ],
  },
  {
    category: 'Filters',
    partType: 'Engine Oil Filter',
    brands: ['Mann', 'Sakura'],
    skuPattern: 'W11{b}###',
    priceBand: [450, 1100],
    stockBand: [8, 44],
    vehicles: [HILUX, PATROL],
    shape: 'canister',
    specs: [
      'Heavy-duty spin-on filter',
      'Silicone anti-drainback valve',
      'Suitable for extended dusty conditions',
    ],
  },
  {
    category: 'Filters',
    partType: 'Air Filter Element',
    brands: ['Mann', 'Denso', 'Bosch'],
    skuPattern: 'C26{b}###',
    priceBand: [650, 1600],
    stockBand: [6, 36],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'filter',
    specs: [
      'Panel-type cellulose element',
      'OE sealing frame fit',
      'Protects against fine road dust',
    ],
  },
  {
    category: 'Filters',
    partType: 'Air Filter Element',
    brands: ['Mann', 'Sakura'],
    skuPattern: 'C29{b}###',
    priceBand: [850, 2100],
    stockBand: [5, 28],
    vehicles: [HILUX],
    shape: 'filter',
    specs: [
      'High-capacity truck panel filter',
      'Multi-layer media for off-road dust',
      'OE airbox fitment',
    ],
  },
  {
    category: 'Filters',
    partType: 'Cabin Air Filter',
    brands: ['Mann', 'Bosch', 'Denso'],
    skuPattern: 'CU21{b}###',
    priceBand: [500, 1300],
    stockBand: [5, 30],
    vehicles: [COROLLA_E170, TUCSON],
    shape: 'filter',
    specs: ['Particulate cabin filter', 'Filters pollen and fine dust', 'Tool-free replacement'],
  },
  {
    category: 'Filters',
    partType: 'Fuel Filter',
    brands: ['Mann', 'Bosch'],
    skuPattern: 'WK81{b}###',
    priceBand: [700, 1800],
    stockBand: [3, 18],
    vehicles: [PATROL, HILUX],
    shape: 'canister',
    specs: ['Inline fuel filter cartridge', 'Water-separation media', 'OE quick-connect fittings'],
  },

  // ---- Ignition ----
  {
    category: 'Ignition',
    partType: 'Spark Plug (each)',
    brands: ['NGK', 'Denso'],
    skuPattern: 'ILK{b}####',
    priceBand: [280, 650],
    stockBand: [12, 80],
    vehicles: [COROLLA_E140, COROLLA_E170, TUCSON, JIMNY],
    shape: 'plug',
    specs: ['Iridium long-life electrode', 'OE heat range', 'Pre-gapped, sold individually'],
  },
  {
    category: 'Ignition',
    partType: 'Spark Plug (each)',
    brands: ['NGK', 'Denso'],
    skuPattern: 'ZFR{b}####',
    priceBand: [220, 480],
    stockBand: [10, 70],
    vehicles: [HILUX, PATROL],
    shape: 'plug',
    specs: ['Copper-core standard plug', 'OE heat range for truck engines', 'Sold individually'],
  },
  {
    category: 'Ignition',
    partType: 'Ignition Coil',
    brands: ['Denso', 'Bosch', 'Hitachi'],
    skuPattern: 'IC13{b}###',
    priceBand: [1800, 4200],
    stockBand: [2, 14],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'coil',
    specs: [
      'Pencil-type direct ignition coil',
      'OE connector and resistance',
      'Diagnosed for misfire correction',
    ],
  },
  {
    category: 'Ignition',
    partType: 'Ignition Coil',
    brands: ['Denso', 'Hitachi'],
    skuPattern: 'IC29{b}###',
    priceBand: [2100, 4800],
    stockBand: [2, 10],
    vehicles: [TUCSON],
    shape: 'coil',
    specs: ['Coil-on-plug unit', 'OE-specified primary resistance', 'Includes mounting bolt'],
  },

  // ---- Suspension ----
  {
    category: 'Suspension',
    partType: 'Front Shock Absorber',
    brands: ['KYB', 'Monroe'],
    skuPattern: 'KG{b}#####',
    priceBand: [3800, 8500],
    stockBand: [2, 16],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'shock',
    specs: ['Gas-charged twin-tube strut insert', 'Excel-G OE-replacement series', 'Sold per side'],
  },
  {
    category: 'Suspension',
    partType: 'Rear Shock Absorber',
    brands: ['KYB', 'Monroe'],
    skuPattern: 'KG4{b}####',
    priceBand: [3400, 7600],
    stockBand: [2, 16],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'shock',
    specs: ['Twin-tube gas shock', 'Excel-G series', 'Sold per side'],
  },
  {
    category: 'Suspension',
    partType: 'Front Shock Absorber',
    brands: ['KYB', 'Old Man Emu'],
    skuPattern: 'KGA{b}####',
    priceBand: [5200, 11800],
    stockBand: [2, 12],
    vehicles: [HILUX],
    shape: 'shock',
    specs: ['Heavy-duty truck strut', 'Rated for corrugated gravel roads', 'Sold per side'],
  },
  {
    category: 'Suspension',
    partType: 'Front Shock Absorber',
    brands: ['KYB'],
    skuPattern: 'KGP{b}####',
    priceBand: [5600, 12500],
    stockBand: [1, 8],
    vehicles: [PATROL],
    shape: 'shock',
    specs: [
      'Heavy-duty 4x4 strut insert',
      'Designed for solid-axle patrol suspension',
      'Sold per side',
    ],
  },
  {
    category: 'Suspension',
    partType: 'Rear Shock Absorber',
    brands: ['KYB', 'Mando'],
    skuPattern: 'KGT{b}####',
    priceBand: [3600, 7900],
    stockBand: [2, 14],
    vehicles: [TUCSON],
    shape: 'shock',
    specs: ['Gas-charged rear damper', 'OE ride quality', 'Sold per side'],
  },
  {
    category: 'Suspension',
    partType: 'Lower Control Arm',
    brands: ['Febi', '555'],
    skuPattern: 'CA30{b}###',
    priceBand: [3200, 7400],
    stockBand: [1, 8],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'arm',
    specs: [
      'Complete arm with ball joint and bushings',
      'Left or right fitment as listed',
      'Forged steel construction',
    ],
  },
  {
    category: 'Suspension',
    partType: 'Tie Rod End',
    brands: ['555', 'Febi'],
    skuPattern: 'SE{b}#####',
    priceBand: [650, 1500],
    stockBand: [4, 24],
    vehicles: [COROLLA_E140, COROLLA_E170, JIMNY],
    shape: 'joint',
    specs: ['Outer steering tie rod end', 'Includes castle nut and cotter pin', 'Greaseable joint'],
  },
  {
    category: 'Suspension',
    partType: 'Stabilizer Link',
    brands: ['555', 'Febi', 'CTR'],
    skuPattern: 'SL{b}#####',
    priceBand: [480, 1200],
    stockBand: [4, 30],
    vehicles: [COROLLA_E140, COROLLA_E170, TUCSON],
    shape: 'joint',
    specs: ['Front sway-bar link', 'Sealed ball sockets', 'Sold per side'],
  },
  {
    category: 'Suspension',
    partType: 'Ball Joint',
    brands: ['555', 'CTR'],
    skuPattern: 'BJ{b}#####',
    priceBand: [750, 1900],
    stockBand: [3, 20],
    vehicles: [HILUX],
    shape: 'joint',
    specs: ['Lower suspension ball joint', 'Press-fit OE replacement', 'Includes hardware'],
  },

  // ---- Belts & Hoses ----
  {
    category: 'Belts and Hoses',
    partType: 'Serpentine Drive Belt',
    brands: ['Gates', 'Bando'],
    skuPattern: '6PK####{b}',
    priceBand: [550, 1400],
    stockBand: [5, 30],
    vehicles: [COROLLA_E140, COROLLA_E170, JIMNY],
    shape: 'belt',
    specs: ['EPDM multi-rib belt', 'OE length and rib count', 'Quiet-running construction'],
  },
  {
    category: 'Belts and Hoses',
    partType: 'Serpentine Drive Belt',
    brands: ['Gates', 'Bando'],
    skuPattern: '7PK####{b}',
    priceBand: [700, 1700],
    stockBand: [4, 24],
    vehicles: [HILUX, TUCSON],
    shape: 'belt',
    specs: ['Heavy-duty EPDM belt', 'OE routing length', 'Resistant to oil and heat'],
  },
  {
    category: 'Belts and Hoses',
    partType: 'Timing Belt Kit',
    brands: ['Gates', 'Contitech'],
    skuPattern: 'K01{b}####',
    priceBand: [2900, 6800],
    stockBand: [1, 10],
    vehicles: [COROLLA_E140, PATROL],
    shape: 'belt',
    specs: [
      'Kit includes belt, tensioner and idler',
      'OE replacement interval parts',
      'Tooth profile matched to OE',
    ],
  },
  {
    category: 'Belts and Hoses',
    partType: 'Radiator Hose Upper',
    brands: ['Gates', 'Samco'],
    skuPattern: 'RH22{b}###',
    priceBand: [480, 1100],
    stockBand: [3, 18],
    vehicles: [COROLLA_E140, HILUX],
    shape: 'hose',
    specs: [
      'Molded EPDM coolant hose',
      'OE shape and clamps fitment',
      'Rated to OE temperature range',
    ],
  },

  // ---- Cooling ----
  {
    category: 'Cooling',
    partType: 'Radiator',
    brands: ['Denso', 'Koyorad'],
    skuPattern: 'RAD{b}#####',
    priceBand: [6500, 14800],
    stockBand: [1, 8],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'radiator',
    specs: [
      'Aluminum core with plastic tanks',
      'OE mounting points and fittings',
      'Includes radiator cap seat',
    ],
  },
  {
    category: 'Cooling',
    partType: 'Radiator',
    brands: ['Denso', 'Koyorad'],
    skuPattern: 'RADH{b}####',
    priceBand: [8900, 18900],
    stockBand: [1, 6],
    vehicles: [HILUX],
    shape: 'radiator',
    specs: ['Heavy-duty high-capacity core', 'Designed for hot-climate operation', 'OE fitment'],
  },
  {
    category: 'Cooling',
    partType: 'Water Pump',
    brands: ['Aisin', 'GMB'],
    skuPattern: 'WP{b}######',
    priceBand: [2200, 5400],
    stockBand: [1, 10],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'pump',
    specs: ['Cast housing with sealed bearing', 'Includes gasket', 'OE pulley flange'],
  },
  {
    category: 'Cooling',
    partType: 'Thermostat',
    brands: ['Aisin', 'Motorad'],
    skuPattern: 'TH{b}#####',
    priceBand: [380, 900],
    stockBand: [4, 24],
    vehicles: [COROLLA_E140, COROLLA_E170, HILUX, TUCSON, JIMNY],
    shape: 'sensor',
    specs: [
      'OE opening temperature 82C',
      'Includes gasket or o-ring as fitted',
      'Wax-element precision valve',
    ],
  },

  // ---- Electrical ----
  {
    category: 'Electrical',
    partType: 'Alternator',
    brands: ['Denso', 'Bosch'],
    skuPattern: 'ALT{b}#####',
    priceBand: [9500, 21000],
    stockBand: [1, 5],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'alternator',
    specs: ['OE-output 90A unit', 'Remanufactured to OE specification', 'Pulley included'],
  },
  {
    category: 'Electrical',
    partType: 'Starter Motor',
    brands: ['Denso', 'Bosch'],
    skuPattern: 'STR{b}#####',
    priceBand: [7800, 17500],
    stockBand: [1, 5],
    vehicles: [COROLLA_E140, HILUX],
    shape: 'alternator',
    specs: ['OE-fit reduction starter', 'Tested under load', 'Solenoid included'],
  },
  {
    category: 'Electrical',
    partType: 'Battery 12V',
    brands: ['Bosch', 'Varta', 'Exide'],
    skuPattern: 'BAT{b}#####',
    priceBand: [9800, 19500],
    stockBand: [2, 10],
    vehicles: [COROLLA_E140, COROLLA_E170, HILUX, PATROL, TUCSON, JIMNY],
    shape: 'battery',
    specs: [
      'Maintenance-free calcium battery',
      'OE cold-cranking rating',
      'Carry-in warranty card included',
    ],
  },
  {
    category: 'Electrical',
    partType: 'Headlight Bulb H4',
    brands: ['Philips', 'Osram'],
    skuPattern: 'H4X{b}####',
    priceBand: [320, 850],
    stockBand: [8, 50],
    vehicles: [COROLLA_E140, HILUX, PATROL, JIMNY],
    shape: 'bulb',
    specs: ['Halogen H4 twin-filament bulb', 'OE wattage 60/55W', 'Sold individually'],
  },

  // ---- Lighting ----
  {
    category: 'Lighting',
    partType: 'Headlamp Assembly',
    brands: ['Koito', 'TYC'],
    skuPattern: 'HL{b}######',
    priceBand: [8500, 19500],
    stockBand: [1, 6],
    vehicles: [COROLLA_E140],
    shape: 'lamp',
    specs: [
      'Complete halogen headlamp unit',
      'Left or right as listed',
      'Includes adjusters and bulb holders',
    ],
  },
  {
    category: 'Lighting',
    partType: 'Tail Lamp Assembly',
    brands: ['Koito', 'TYC'],
    skuPattern: 'TL{b}######',
    priceBand: [5200, 12800],
    stockBand: [1, 6],
    vehicles: [COROLLA_E170],
    shape: 'lamp',
    specs: [
      'OE-pattern rear combination lamp',
      'Left or right as listed',
      'Lens and housing complete',
    ],
  },
  {
    category: 'Lighting',
    partType: 'Fog Lamp',
    brands: ['TYC', 'Depo'],
    skuPattern: 'FL{b}######',
    priceBand: [1800, 4200],
    stockBand: [1, 8],
    vehicles: [TUCSON, HILUX],
    shape: 'lamp',
    specs: ['Bumper-mounted fog lamp', 'Includes bulb and connector', 'Left or right as listed'],
  },

  // ---- Drivetrain ----
  {
    category: 'Drivetrain',
    partType: 'Clutch Kit',
    brands: ['Aisin', 'Exedy'],
    skuPattern: 'CK{b}######',
    priceBand: [9800, 21500],
    stockBand: [1, 6],
    vehicles: [HILUX],
    shape: 'disc',
    specs: [
      'Kit includes disc, pressure plate and release bearing',
      'OE diameter and spline',
      'For manual transmission models',
    ],
  },
  {
    category: 'Drivetrain',
    partType: 'Wheel Bearing Hub',
    brands: ['NTN', 'Koyo', 'NSK'],
    skuPattern: 'WB{b}######',
    priceBand: [2400, 5600],
    stockBand: [2, 12],
    vehicles: [COROLLA_E140, COROLLA_E170],
    shape: 'bearing',
    specs: [
      'Front hub bearing assembly',
      'Sealed for life',
      'Includes ABS encoder ring where fitted',
    ],
  },
  {
    category: 'Drivetrain',
    partType: 'CV Joint Outer',
    brands: ['NTN', 'GSP'],
    skuPattern: 'CV{b}######',
    priceBand: [2800, 6400],
    stockBand: [1, 10],
    vehicles: [COROLLA_E140, COROLLA_E170, JIMNY],
    shape: 'joint',
    specs: ['Outer constant-velocity joint', 'Includes boot, grease and clamps', 'OE spline count'],
  },

  // ---- Engine ----
  {
    category: 'Engine',
    partType: 'Oxygen Sensor',
    brands: ['Denso', 'Bosch'],
    skuPattern: 'OX{b}######',
    priceBand: [2800, 6900],
    stockBand: [1, 10],
    vehicles: [COROLLA_E140, COROLLA_E170, TUCSON],
    shape: 'sensor',
    specs: ['Upstream zirconia sensor', 'OE connector and wire length', 'Direct-fit, no splicing'],
  },
  {
    category: 'Engine',
    partType: 'Valve Cover Gasket',
    brands: ['Ishino', 'Ajusa'],
    skuPattern: 'VC{b}######',
    priceBand: [650, 1700],
    stockBand: [2, 16],
    vehicles: [COROLLA_E140, HILUX, PATROL],
    shape: 'gasket',
    specs: ['Molded rubber gasket set', 'Includes spark plug tube seals', 'OE fitment'],
  },
  {
    category: 'Engine',
    partType: 'Mass Air Flow Sensor',
    brands: ['Denso', 'Bosch'],
    skuPattern: 'MAF{b}#####',
    priceBand: [4500, 10800],
    stockBand: [1, 8],
    vehicles: [COROLLA_E170, TUCSON],
    shape: 'sensor',
    specs: ['Hot-film air flow meter', 'OE housing and connector', 'No programming required'],
  },

  // ---- Wipers ----
  {
    category: 'Wipers',
    partType: 'Wiper Blade Set',
    brands: ['Bosch', 'Denso'],
    skuPattern: 'WB24{b}###',
    priceBand: [550, 1300],
    stockBand: [6, 40],
    vehicles: [COROLLA_E140, COROLLA_E170, TUCSON],
    shape: 'blade',
    specs: ['Aerotwin-style flat blades', 'Driver and passenger pair', 'OE-length fitment'],
  },
  {
    category: 'Wipers',
    partType: 'Wiper Blade Set',
    brands: ['Bosch'],
    skuPattern: 'WB22{b}###',
    priceBand: [600, 1400],
    stockBand: [4, 30],
    vehicles: [HILUX, PATROL, JIMNY],
    shape: 'blade',
    specs: ['Heavy-duty flat blade pair', 'UV-resistant rubber element', 'OE-length fitment'],
  },
];

/** Categories in display order; each becomes a taxonomy node under the demo root. */
export const demoCategories = [
  'Braking',
  'Filters',
  'Ignition',
  'Suspension',
  'Belts and Hoses',
  'Cooling',
  'Electrical',
  'Lighting',
  'Drivetrain',
  'Engine',
  'Wipers',
] as const;

export interface DemoTenant {
  slug: string;
  name: string;
  legalName: string;
  ownerEmail: string;
  city: string;
  /** Categories this seller stocks; size of assortment is drawn from them. */
  categories: string[];
  productCount: number;
  approved: boolean;
}

export const demoTenants: DemoTenant[] = [
  {
    slug: 'addis-auto-parts',
    name: 'Addis Auto Parts Trading',
    legalName: 'Addis Auto Parts Trading PLC',
    ownerEmail: 'owner@addisautoparts.example.et',
    city: 'Addis Ababa',
    categories: ['Braking', 'Filters', 'Suspension', 'Ignition'],
    productCount: 34,
    approved: true,
  },
  {
    slug: 'merkato-parts-house',
    name: 'Merkato Parts House',
    legalName: 'Merkato Parts House PLC',
    ownerEmail: 'owner@merkatoparts.example.et',
    city: 'Addis Ababa',
    categories: ['Filters', 'Belts and Hoses', 'Engine', 'Wipers'],
    productCount: 30,
    approved: true,
  },
  {
    slug: 'sheger-automotive',
    name: 'Sheger Automotive Supplies',
    legalName: 'Sheger Automotive Supplies PLC',
    ownerEmail: 'owner@shegerauto.example.et',
    city: 'Addis Ababa',
    categories: ['Suspension', 'Drivetrain', 'Braking'],
    productCount: 28,
    approved: true,
  },
  {
    slug: 'abay-motors-parts',
    name: 'Abay Motors Parts',
    legalName: 'Abay Motors Parts Enterprise',
    ownerEmail: 'owner@abaymotors.example.et',
    city: 'Bahir Dar',
    categories: ['Cooling', 'Electrical', 'Engine'],
    productCount: 26,
    approved: true,
  },
  {
    slug: 'habesha-auto-zone',
    name: 'Habesha Auto Zone',
    legalName: 'Habesha Auto Zone PLC',
    ownerEmail: 'owner@habeshaauto.example.et',
    city: 'Addis Ababa',
    categories: ['Braking', 'Ignition', 'Lighting', 'Electrical'],
    productCount: 32,
    approved: true,
  },
  {
    slug: 'piassa-auto-center',
    name: 'Piassa Auto Center',
    legalName: 'Piassa Auto Center PLC',
    ownerEmail: 'owner@piassaauto.example.et',
    city: 'Addis Ababa',
    categories: ['Filters', 'Cooling', 'Belts and Hoses', 'Wipers'],
    productCount: 27,
    approved: true,
  },
  {
    slug: 'wollo-sefer-parts',
    name: 'Wollo Sefer Parts',
    legalName: 'Wollo Sefer Parts Trading',
    ownerEmail: 'owner@wollosefer.example.et',
    city: 'Addis Ababa',
    categories: ['Suspension', 'Steering', 'Drivetrain', 'Braking'],
    productCount: 29,
    approved: true,
  },
  {
    slug: 'ethio-japan-parts',
    name: 'Ethio Japan Parts',
    legalName: 'Ethio Japan Parts PLC',
    ownerEmail: 'owner@ethiojapan.example.et',
    city: 'Addis Ababa',
    categories: ['Engine', 'Ignition', 'Filters', 'Electrical'],
    productCount: 31,
    approved: true,
  },
  {
    slug: 'kirkos-auto-supplies',
    name: 'Kirkos Auto Supplies',
    legalName: 'Kirkos Auto Supplies PLC',
    ownerEmail: 'owner@kirkosauto.example.et',
    city: 'Addis Ababa',
    categories: ['Braking', 'Lighting', 'Wipers', 'Filters'],
    productCount: 26,
    approved: true,
  },
  {
    slug: 'gerji-auto-parts',
    name: 'Gerji Auto Parts',
    legalName: 'Gerji Auto Parts Enterprise',
    ownerEmail: 'owner@gerjiauto.example.et',
    city: 'Addis Ababa',
    categories: ['Cooling', 'Belts and Hoses', 'Suspension', 'Drivetrain'],
    productCount: 28,
    approved: true,
  },
  {
    slug: 'lideta-parts-trading',
    name: 'Lideta Parts Trading',
    legalName: 'Lideta Parts Trading PLC',
    ownerEmail: 'owner@lidetaparts.example.et',
    city: 'Addis Ababa',
    categories: ['Braking', 'Filters'],
    productCount: 0,
    approved: false,
  },
  {
    slug: 'bole-road-auto',
    name: 'Bole Road Auto Supply',
    legalName: 'Bole Road Auto Supply PLC',
    ownerEmail: 'owner@boleroadauto.example.et',
    city: 'Addis Ababa',
    categories: ['Electrical', 'Lighting'],
    productCount: 0,
    approved: false,
  },
  {
    slug: 'summit-auto-parts',
    name: 'Summit Auto Parts',
    legalName: 'Summit Auto Parts Trading',
    ownerEmail: 'owner@summitauto.example.et',
    city: 'Addis Ababa',
    categories: ['Suspension', 'Braking'],
    productCount: 0,
    approved: false,
  },
];

/** Shared documented development credential for all demo merchant owners. */
export const DEMO_MERCHANT_PASSWORD = 'Demo-Merchant-2026!';
