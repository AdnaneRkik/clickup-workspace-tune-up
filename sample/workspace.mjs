// The sample company as plain data: Marrowby Studio, a web design studio with six clients.
// Everything here is sample data. No real company, person or client.
//
// Short names: s = status, o = owner, d = due in N days from today (minus = in the past),
// p = priority (1 urgent, 4 low), sub = subtasks, f = custom fields.
// A task without s is in "to do".

export const COMPANY = 'Marrowby Studio';

export const PEOPLE = { M: 'Mira Solen', T: 'Theo Brandt', I: 'Ines Falk', J: 'Jonah Reed' };

// The API cannot create fields, so a person adds these four by hand to the space "Clients".
export const FIELDS = [
  { key: 'Budget', type: 'currency', space: 'Clients' },
  { key: 'budget $', type: 'number', space: 'Clients' },
  { key: 'Hours planned', type: 'number', space: 'Clients' },
  { key: 'Hours used', type: 'number', space: 'Clients' }
];

const s = (name, type) => ({ name, type });

export const SPACES = [
  {
    name: 'Clients',
    statuses: [s('to do', 'open'), s('in progress', 'custom'), s('waiting for client', 'custom'), s('approved', 'done'), s('complete', 'closed')],
    folders: [
      {
        name: 'Active clients',
        lists: [
          {
            name: 'Brindlecrust Bakery',
            tasks: [
              { ref: 'bb01', name: 'Homepage design, round 2', s: 'in progress', o: 'M', d: 5, p: 2, tags: ['design'], f: { Budget: 3200, 'Hours planned': 40, 'Hours used': 26 },
                sub: [
                  { ref: 'bb01a', name: 'New crop for the bread photo', s: 'complete', o: 'I' },
                  { ref: 'bb01b', name: 'Mobile menu spacing', s: 'in progress' }
                ] },
              { ref: 'bb02', name: 'Fix contact form on mobile', o: 'M', d: 3, tags: ['bug'], text: 'Send button is under the keyboard on small phones.' },
              { ref: 'bb03', name: 'Fix the contact form on mobile' },
              { ref: 'bb04', name: 'Write alt text for product photos', o: 'I', d: 8 },
              { ref: 'bb05', name: 'Opening hours wrong on Google profile', s: 'in progress', o: 'M', d: -6, tags: ['asap'] },
              { ref: 'bb06', name: 'Order page: add allergen list', s: 'in progress', d: 6, text: 'List comes from the kitchen, 14 allergens.' },
              { ref: 'bb07', name: 'Set up online cake orders', s: 'waiting for client', o: 'M', text: 'They still have to pick a payment provider.' },
              { ref: 'bb08', name: 'Launch checklist', o: 'M', d: 14 },
              { ref: 'bb09', name: 'Get logo as SVG from the printer', s: 'complete' }
            ]
          },
          {
            name: 'Ambleford Dental',
            tasks: [
              { ref: 'ad01', name: 'Booking page: connect the calendar', s: 'in progress', o: 'T', d: -41, p: 1, f: { Budget: 1900, 'Hours planned': 16, 'Hours used': 21 } },
              { ref: 'ad02', name: 'Team page with portraits', s: 'in progress', o: 'T' },
              { ref: 'ad03', name: 'Cookie banner text' },
              { ref: 'ad04', name: 'Treatment pages, first five', s: 'approved', o: 'T', d: -10,
                sub: [
                  { ref: 'ad04a', name: 'Page: teeth whitening', s: 'complete', o: 'T' },
                  { ref: 'ad04b', name: 'Page: implants', o: 'T' }
                ] },
              { ref: 'ad05', name: 'Speed up homepage on phones', o: 'T', d: 9, text: 'The photo at the top is 4 MB.' },
              { ref: 'ad06', name: 'Top picture too heavy, page loads slowly on mobile', o: 'J', d: 9 },
              { ref: 'ad07', name: 'Test booking emails', o: 'T', d: 0 },
              { ref: 'ad08', name: 'Privacy page update', s: 'complete', o: 'T', d: -18 },
              { ref: 'ad09', name: 'Price list as PDF', o: 'T', d: 11 },
              { ref: 'ad10', name: 'Price list as PDF', o: 'T', d: 18, text: 'With the new prices for 2027.' }
            ]
          },
          {
            name: 'Yewtide Yoga',
            tasks: [
              { ref: 'yy01', name: 'Class timetable: new plugin', s: 'in progress', o: 'M', d: 2, f: { Budget: 850, 'Hours planned': 12 } },
              { ref: 'yy02', name: 'Fix double booking in the Friday class', s: 'in progress', d: 1, tags: ['urgent'] },
              { ref: 'yy03', name: 'Homepage design, round 1', s: 'complete', o: 'I', d: -21 },
              { ref: 'yy04', name: 'Homepage design, round 2', s: 'in progress', o: 'I', d: 7, tags: ['design'] },
              { ref: 'yy05', name: 'Teacher bios', s: 'waiting for client', o: 'M', text: 'Two of six are in.' },
              { ref: 'yy06', name: 'Newsletter sign-up form', s: 'in progress', o: 'I' },
              { ref: 'yy07', name: 'Gift voucher page', o: 'I', d: -9 },
              { ref: 'yy08', name: 'Photos for the retreat page', o: 'I', d: 12 }
            ]
          },
          {
            name: 'Tansworth Furniture',
            tasks: [
              { ref: 'tf01', name: 'Write alt text for product photos', o: 'J', d: 10 },
              { ref: 'tf02', name: 'Import 140 products from the old shop', s: 'in progress', o: 'J', d: -15, p: 2, f: { 'budget $': 4800 } },
              { ref: 'tf03', name: 'Shipping prices for Scotland', s: 'in progress' },
              { ref: 'tf04', name: 'Product filter: type of wood', o: 'J', d: 16 },
              { ref: 'tf05', name: 'Checkout test with a real card', o: 'J', d: 20,
                sub: [{ ref: 'tf05a', name: 'Test a refund' }] },
              { ref: 'tf06', name: 'Return policy page', s: 'in progress', o: 'J', d: 4, tags: ['rush'], f: { 'budget $': 300 } },
              { ref: 'tf07', name: 'Compress product photos', s: 'approved', o: 'J', d: -5,
                sub: [
                  { ref: 'tf07a', name: 'Sofas', s: 'complete' },
                  { ref: 'tf07b', name: 'Tables', s: 'complete' }
                ] },
              { ref: 'tf08', name: 'Add size guide', o: 'J', d: 6 },
              { ref: 'tf09', name: 'Size guide - add' }
            ]
          },
          {
            name: 'Muddlepaw Vets',
            tasks: [
              { ref: 'mv01', name: 'Emergency number in the header', s: 'in progress', d: 1, tags: ['urgent'] },
              { ref: 'mv02', name: 'Online pet registration form', s: 'in progress', o: 'T', d: 9, f: { 'budget $': 1400 },
                sub: [{ ref: 'mv02a', name: 'Different questions for cats and dogs', s: 'in progress' }] },
              { ref: 'mv03', name: 'Text for the vaccination reminder', o: 'T', d: -4 },
              { ref: 'mv04', name: 'Map and parking info', o: 'T', d: 13 },
              { ref: 'mv05', name: 'New photos of the clinic', s: 'waiting for client', o: 'T', d: -20 },
              { ref: 'mv06', name: 'Pet registration form: error messages', o: 'T', d: 9 },
              { ref: 'mv07', name: 'Domain transfer', s: 'complete', o: 'T', d: -14,
                sub: [{ ref: 'mv07a', name: 'Change the DNS records', o: 'T', d: -12 }] }
            ]
          },
          {
            name: 'Dunmarrow Legal',
            tasks: [
              { ref: 'dl01', name: 'Rewrite the practice area pages', s: 'in progress', o: 'T', d: 6, f: { Budget: 2600 } },
              { ref: 'dl02', name: 'Lawyer profiles', s: 'in progress', o: 'T', text: 'Seven people, 120 words each.' },
              { ref: 'dl03', name: 'Contact form goes to spam', s: 'in progress', d: -1, p: 1, tags: ['asap'] },
              { ref: 'dl04', name: 'Renew SSL certificate', s: 'complete', o: 'T', d: -340 },
              { ref: 'dl05', name: 'Renew SSL certificate', o: 'T', d: 25 },
              { ref: 'dl06', name: 'Add the office in Leeds', o: 'T', d: 15 },
              { ref: 'dl07', name: 'Import the old blog' },
              { ref: 'dl08', name: 'Cookie banner text', o: 'T', d: 8 }
            ]
          }
        ]
      },
      {
        name: 'Care plans',
        lists: [
          {
            name: 'Monthly care',
            tasks: [
              { ref: 'mc01', name: 'Monthly report November', s: 'complete', o: 'J', d: -28 },
              { ref: 'mc02', name: 'Monthly report December', o: 'J', d: 2 },
              { ref: 'mc03', name: 'Monthly report January', o: 'J', d: 33 },
              { ref: 'mc04', name: 'Plugin updates, Brindlecrust', o: 'J', d: 4 },
              { ref: 'mc05', name: 'Plugin updates, Yewtide', o: 'J', d: 4 },
              { ref: 'mc06', name: 'Backup test, Ambleford', s: 'in progress', o: 'J', d: 1 },
              { ref: 'mc07', name: 'Check broken links, week 52', s: 'complete', o: 'J', d: -5 },
              { ref: 'mc08', name: 'Check broken links, week 53', o: 'J', d: 3 },
              { ref: 'mc09', name: 'Uptime alerts to the shared inbox', s: 'in progress', d: 5 }
            ]
          }
        ]
      }
    ],
    lists: [
      {
        name: 'Inbox',
        tasks: [
          { ref: 'in01', name: 'Brindlecrust: fix contact form on mobile' },
          { ref: 'in02', name: 'Ambleford wants a new photo on the team page' },
          { ref: 'in03', name: 'Yewtide: change the price of the 10 class card', tags: ['asap'] },
          { ref: 'in04', name: 'Muddlepaw - phone number in the footer is old', tags: ['urgent'] },
          { ref: 'in05', name: 'Ring the printer about business cards' },
          { ref: 'in06', name: 'Compare hosting prices for Tansworth and Dunmarrow' },
          { ref: 'in07', name: 'Dunmarrow Legal: Welsh version of the contact page', o: 'T', d: 19 },
          { ref: 'in08', name: 'The bakery asks if we can add a jobs page' }
        ]
      }
    ]
  },
  {
    name: 'Studio',
    statuses: [s('to do', 'open'), s('doing', 'custom'), s('on hold', 'custom'), s('complete', 'closed')],
    folders: [],
    lists: [
      {
        name: 'Admin',
        tasks: [
          { ref: 'am01', name: 'Renew software licences', s: 'doing', o: 'M', d: 3 },
          { ref: 'am02', name: 'Send the December invoices', s: 'doing', o: 'M', d: -1, tags: ['urgent'] },
          { ref: 'am03', name: 'Holiday calendar 2027', o: 'M', d: 4 },
          { ref: 'am04', name: 'New contract template', s: 'on hold', o: 'M' },
          { ref: 'am05', name: 'Collect receipts for the accountant', s: 'doing' },
          { ref: 'am06', name: 'Change the office Wi-Fi password', s: 'complete' }
        ]
      },
      {
        name: 'Studio website',
        tasks: [
          { ref: 'sw01', name: 'Case study: Tansworth Furniture', s: 'doing', o: 'I', d: 10 },
          { ref: 'sw02', name: 'Rewrite the services page', s: 'doing', o: 'I' },
          { ref: 'sw03', name: 'New team photo' },
          { ref: 'sw04', name: 'Blog post: how we plan a launch', s: 'complete', o: 'I', d: -7,
            sub: [{ ref: 'sw04a', name: 'Pictures for the post', o: 'I' }] },
          { ref: 'sw05', name: 'Shorter contact form', o: 'I', d: 21 },
          { ref: 'sw06', name: 'Blog post: how to write alt text', o: 'I', d: 17 }
        ]
      },
      {
        name: 'Misc',
        tasks: [
          { ref: 'ms01', name: 'Tansworth: delivery text on the product page', s: 'doing', o: 'J', d: 3 },
          { ref: 'ms02', name: 'Yewtide Yoga logo files, where are they?' },
          { ref: 'ms03', name: 'Buy two yoga mats for the break room' },
          { ref: 'ms04', name: 'Quotes from Muddlepaw for our case study' },
          { ref: 'ms05', name: 'Dunmarrow Legal: find the old hosting login', s: 'complete', o: 'T' },
          { ref: 'ms06', name: 'Try the new design tool', s: 'on hold', o: 'I' },
          { ref: 'ms07', name: 'Standing desk for Theo', o: 'M', d: 30 }
        ]
      }
    ]
  },
  {
    name: 'Old stuff',
    statuses: [s('to do', 'open'), s('wip', 'custom'), s('complete', 'closed')],
    folders: [],
    lists: [
      {
        name: 'Website relaunch 2025',
        tasks: [
          { ref: 'or01', name: 'Colours for the new logo', s: 'wip', o: 'I', d: -210 },
          { ref: 'or02', name: 'Write the about page', s: 'wip' },
          { ref: 'or03', name: 'Pick a web host', s: 'complete', o: 'J', d: -230 },
          { ref: 'or04', name: 'Move the blog to the new site', o: 'J', d: -180 },
          { ref: 'or05', name: 'Send logo files to the printer', o: 'I', d: -160 },
          { ref: 'or06', name: 'Send logo files to printer', o: 'I', d: -160 },
          { ref: 'or07', name: 'Photos of the old office', s: 'complete' }
        ]
      },
      {
        name: 'Spring fair booth',
        tasks: [
          { ref: 'es01', name: 'Book the booth', s: 'complete', o: 'M', d: -260 },
          { ref: 'es02', name: 'Print the roll-up banner', s: 'wip', o: 'M', d: -240 },
          { ref: 'es03', name: 'Flyer text', s: 'complete', o: 'I', d: -245 },
          { ref: 'es04', name: 'Thank-you email to visitors' }
        ]
      },
      { name: 'New List', tasks: [] },
      { name: 'Templates', tasks: [] }
    ]
  }
];
