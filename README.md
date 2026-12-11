# shouldisellmystartup.com

A Kelly-criterion answer to whether you should take the offer for your startup.

Live at https://shouldisellmystartup.com

## Develop

A static site with no build step. Serve the folder with any web server:

```bash
python3 -m http.server 8642
```

- `index.html`, `styles.css`, `app.js`: the page and its UI
- `kelly.js`: the model (distribution fitting and Kelly scoring)
- `test.js`: sanity checks for the model, run with `node test.js`

## Deploy

GitHub Pages serves the `main` branch from the repository root. `CNAME` sets the custom domain.

Not financial advice.
