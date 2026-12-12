# Richwell Canteen

A web-based cafeteria ordering system for Richwell Colleges, Incorporated. Students order from a kiosk-style website, and canteen staff manage orders, stock, the menu, and sales from a staff panel.

- **Live website (full system):** https://richwell-canteen.onrender.com
- **GitHub Pages (static preview):** https://sanjoselenarddale15-code.github.io/Richwell-Canteen/
- **Source code:** https://github.com/sanjoselenarddale15-code/Richwell-Canteen

> The full system is hosted on Render's free tier, which sleeps when idle. The first load after a quiet period can take about a minute.
>
> The GitHub Pages link only serves the static pages (HTML, CSS, JavaScript, and images). Student ID checking, ordering, and staff login need the Node.js server, so they work only on the Render site or when running locally.

## Purpose

Ordering at a school canteen is usually done in a line, with orders written down by hand. Richwell Canteen replaces that with an online kiosk flow so students can order faster, staff can see every order in one place, and stock is tracked automatically.

## Intended Users

| User | What they do |
|---|---|
| Students | Verify their Student ID, browse the menu, and place an order. |
| Guests / visitors | Order by entering a name, without a Student ID. |
| Staff | Process orders, update stock, and view sales. |
| Manager | Everything staff can do, plus managing the menu and student records and resolving no-show orders. |

## Main Features

### Student kiosk

- Enter a registered Student ID. The system checks it against the school database and accepts only enrolled students.
- Choose Dine-in or Take-out.
- Browse the menu by category: meals, biscuits, drinks, chips, ice cream, school supplies, and bread.
- Add items to a cart and choose Cash or GCash as the payment method.
- Out-of-stock items cannot be ordered, and quantities are limited per item.
- Unpaid orders are cancelled automatically (30 minutes for students, 10 minutes for guests) and the stock is returned.
- A Now Serving display screen shows which orders are preparing and which are ready.

### Staff panel (login required)

- **Orders:** accept, deny, mark as ready, complete, or cancel orders. A kitchen queue shows the cooking order, and any paid order can be marked Rush to move to the front.
- **Inventory:** update stock counts.
- **Menu (manager):** add, edit, or remove products and set prices.
- **Student records (manager):** add, edit, or remove students and their enrollment status.
- **No-show (manager):** refund or re-make paid orders that were never picked up.
- **Sales:** view sales history.

## Technologies Used

| Technology | Role in the project |
|---|---|
| HTML | Page structure for the kiosk, cart, staff panel, and display screen. |
| CSS (`css/styles.css`) | Styling and the responsive layout for desktop, tablet, and mobile. |
| JavaScript (`js/script.js`, `js/staff.js`) | Kiosk flow, cart, staff panel behavior, and calls to the server API. |
| Node.js (`server/server.js`) | Web server that serves the pages and provides the JSON API. It uses only built-in Node modules, so there are no npm dependencies. |
| SQLite (`node:sqlite`) | Database that stores the menu, inventory, students, orders, staff accounts, and login sessions. |
| Data structures (`server/structures.js`) | Stack, queue, priority queue, set, and map. |
| JSON files (`server/jsonfiles.js`) | Encode, write, read, and decode a JSON backup of the database. |
| Git and GitHub | Version control and source code hosting. |
| GitHub Pages | Free hosting of the static pages as a preview. |
| Render | Hosting and deployment of the full system (server and database). |

### Data structures in use

| Structure | Class | Used for |
|---|---|---|
| Stack | `Stack` | Order-change history, newest first (`GET /api/staff/history`) |
| Queue | `Queue` | Payment line, longest waiting first |
| Priority queue (binary heap) | `PriorityQueue` | Kitchen line: rush orders first, then oldest (`GET /api/staff/dispatch`) |
| Set | `IdSet` | Rejects duplicate Student IDs |
| Map | `CatalogMap` | Product ID to product, with a category index |

## Security

- Staff passwords are hashed with scrypt using a random salt, and compared in constant time.
- Login sessions use random tokens stored in HttpOnly, SameSite=Strict cookies, and expire after 12 hours.
- Staff and manager API routes check the user's role on the server, so restricted features cannot be reached without the right login.
- Rate limiting is applied to login, Student ID checks, and order placement.
- Input is validated on the server: Student ID format, order type, payment method, quantities, and stock.
- Static files are served only from whitelisted folders (`css`, `js`, `images`, `student`, `staff`) and `index.html`, with path traversal blocked.
- Security headers are set (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and HSTS in production).
- In production, staff passwords come from environment variables (see below) or are randomly generated on first start. They are never taken from the seed file.

## Project Structure

```
Richwell-Canteen/
├── index.html            Landing page (choose Student or Staff portal)
├── student/
│   ├── menu.html         Kiosk menu
│   └── cart.html         Cart and checkout
├── staff/
│   ├── login.html        Staff login
│   ├── orders.html       Order management
│   ├── inventory.html    Stock management
│   ├── menu.html         Menu management (manager)
│   ├── students.html     Student records (manager)
│   ├── no-show.html      No-show orders (manager)
│   ├── sales.html        Sales history
│   ├── display.html      "Now Serving" screen
│   └── logout.html
├── css/styles.css        Styles
├── js/
│   ├── script.js         Student kiosk logic and API helper
│   └── staff.js          Staff panel logic
├── images/               Logo and product photos
├── package.json          Start script and Node version
├── README.md
└── server/
    ├── server.js         Web server, API, and database
    ├── structures.js     Stack, queue, priority queue, set, and map
    ├── jsonfiles.js      JSON file encode, write, and read
    └── seed/             Starting data (menu, inventory, students, staff)
```

All of these files are at the top level of the repository. `index.html` must stay at the root so GitHub Pages and the server can find it.

## Running Locally

**Requirements:** Node.js 22.13 or newer (needed for the built-in `node:sqlite` module). No `npm install` is needed.

```bash
git clone https://github.com/sanjoselenarddale15-code/Richwell-Canteen.git
cd Richwell-Canteen
node server/server.js
```

Then open http://localhost:3000.

On first start the server creates the database in a `storage/` folder and fills it from `server/seed/`. For local testing only, the staff accounts listed in `server/seed/staff.json` are created.

## Deployment (Render)

Create a Web Service from the GitHub repository with these settings:

| Setting | Value |
|---|---|
| Root Directory | (leave empty) |
| Runtime | Node |
| Build command | (leave empty) |
| Start command | `node server/server.js` |

### Environment variables

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Set to `production` to turn on production security behavior. |
| `NODE_VERSION` | Node version on Render (22.13 or newer). |
| `MANAGER_PASSWORD`, `STAFF1_PASSWORD`, `STAFF2_PASSWORD` | Passwords for the matching staff accounts, read when the accounts are first created. If a variable is not set in production, a random password is generated and printed in the Render logs. |
| `DATA_DIR` | Folder for the SQLite database file (default: `storage/`). |
| `PORT` | Port to listen on. Render sets this automatically. |
| `GUEST_ORDERS` | Set to `off` to disable guest ordering. |

**Data persistence:** Render's free tier uses temporary disk storage, so the database resets when the service sleeps, restarts, or is redeployed. To keep orders and menu changes, use a paid instance with a persistent disk and point `DATA_DIR` at it.

## Publishing the Static Pages (GitHub Pages)

These steps publish the static pages only. The Node.js server and database are not part of GitHub Pages.

1. Make sure the repository is **Public** and `index.html` is at the top level (root).
2. Upload the website files to the `main` branch and commit them.
3. Open **Settings → Pages**.
4. Under **Build and deployment**, set **Source** to **Deploy from a branch**, **Branch** to `main`, and **Folder** to `/(root)`. Click **Save**.
5. Wait a few minutes for deployment, then open `https://sanjoselenarddale15-code.github.io/Richwell-Canteen/`.
6. Test the home page, the links, the images, and the styles.

To update the site, edit or upload a file and commit it to `main`. GitHub Pages redeploys automatically.

## JSON Backup

A manager can call `POST /api/staff/export` to write the whole database to `storage/exports/richwell-canteen-export-<date>.json`. The server reads the file back and returns the file name, byte size, and row counts.

## Testing Checklist

- [✓] The website URL opens, and all pages and navigation links work.
- [✓] The menu loads with items and images.
- [✓] A student can verify an ID, add items to the cart, and place an order.
- [✓] Staff can log in, accept or deny an order, and update stock.
- [✓] Manager-only pages are blocked for regular staff and for logged-out visitors.
- [✓] The layout works on desktop and mobile screen sizes.
- [✓] No broken links, missing images, or repeated errors appear.

## Team

- Lenard Dale San Jose
- Angelo Flores
- Rhaine Crystal Laparan

## Acknowledgements

The Richwell Colleges name and logo belong to Richwell Colleges, Incorporated.

© 2026 Richwell Colleges, Incorporated
