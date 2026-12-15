# Luxury Routes — Internal Communication

منصة التواصل الداخلي لشركة Luxury Routes، مبنية لتجمع البريد الداخلي والمحادثات والمكالمات في مساحة عمل واحدة.

## Development

```sh
git clone https://github.com/jy343544-code/mail-bassthalk.git
cd mail-bassthalk
npm install
npm run dev
```

## Core product direction

- Outlook-style internal email: inbox, sent, compose, reading view.
- Private one-to-one and group conversations.
- Internal voice calls between team members.
- Arabic RTL interface with responsive mobile layout.
- First account setup is reserved for the initial system administrator after the account store is reset.

## Security

User roles are enforced on the server and message access is controlled by database Row Level Security. Never expose Supabase service-role credentials in the browser.
