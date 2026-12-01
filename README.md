# ICV

<div align="center">

<img src="public/iconHighDetail.svg" alt="ICV Logo" width="200" />

# ICV — Interactive Context-rich Views for Public Health Data

Open-source, composable web framework for creating release-ready public health emergency interfaces with context-rich, explainable views.

</div>

<table style="width:100%;">
    <tr>
        <td align="center">React</td>
        <td align="center">Node 26</td>
        <td align="center">Next.js</td>
        <td align="center">TypeScript</td>
        <td align="center">Tailwind CSS</td>
        <td align="center">Python 3.12</td>
        <td align="center">Flask API</td>
        <td align="center">Docker 29.3</td>
        <td align="center">PostgreSQL</td>
        <td align="center">D3</td>
        <td align="center">Leaflet</td>
        <td align="center">Recharts</td>
    </tr>
     <tr>
        <td align="center"><img src="https://upload.wikimedia.org/wikipedia/commons/a/a7/React-icon.svg" height="25" /></td>
        <td align="center"><img src="https://upload.wikimedia.org/wikipedia/commons/d/d9/Node.js_logo.svg" height="25" /></td>
        <td align="center"><img src="https://upload.wikimedia.org/wikipedia/commons/8/8e/Nextjs-logo.svg" height="25" /></td>
        <td align="center"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon/icons/typescript/typescript-original.svg" height="25" /></td>
        <td align="center"><img src="https://upload.wikimedia.org/wikipedia/commons/d/d5/Tailwind_CSS_Logo.svg" height="25" /></td>
        <td align="center"><img src="https://upload.wikimedia.org/wikipedia/commons/thumb/c/c3/Python-logo-notext.svg/1920px-Python-logo-notext.svg.png" height="25" /></td>
        <td align="center"><img src="https://upload.wikimedia.org/wikipedia/commons/3/3c/Flask_logo.svg" height="30" /></td>
        <td align="center"><img src="https://upload.wikimedia.org/wikipedia/commons/4/4e/Docker_%28container_engine%29_logo.svg" height="25" /></td>
        <td align="center"><img src="https://upload.wikimedia.org/wikipedia/commons/2/29/Postgresql_elephant.svg" height="25" /></td>
        <td align="center"><img src="https://d3js.org/logo.svg" height="25" /></td>
        <td align="center"><img src="https://leafletjs.com/docs/images/logo.png" height="25" /></td>
        <td align="center"><img src="https://img.shields.io/badge/Recharts-3.11.0-0F766E" height="25" /></td>
    </tr>
</table>


> [!NOTE]
> Please consider using the [`test`](https://github.com/MarcoSchaeferT/ICV-framework/tree/test) branch: while active development takes place in a separate repository, the `test` branch is used for intermediate releases, is kept fully functional, and can contain a significantly updated and improved version of the framework.


## Run the tool

First, copy `.env.example` to `.env` and adjust credentials or feature flags if needed, then start the stack:

```bash
cp .env.example .env
docker compose up
```

## Build Dependencies

> [!NOTE]
> If you want to further develop and/or build the tool yourself, Node.js, Docker, and Python 3.12 must be installed (see versions above).

```bash
# install frontend packages (exact lockfile versions)
npm ci
```

## Local Development

> [!WARNING]
> Ensure that the Docker service is running!

```bash
# start PostgreSQL & run Next.js + Flask in development mode
npm run dev
```

The app is available at [http://localhost:3000](http://localhost:3000) (Flask listens on port `5222`, and Next.js proxies `/api/*` to Flask).

> [!NOTE]
> For database access and Docker Compose configuration, copy `.env.example` to `.env` at the repository root and configure at least:
> - `DATABASE_USER="icv_user"`
> - `DB_PASSWORD_SECRET="<DB_PASSWORD>"`
> - `DATABASE_URL="postgresql://icv_user:<DB_PASSWORD>@127.0.0.1:5333/icv-database?schema=public"`

To run the frontend and backend in separate terminals while debugging:

```bash
# 1. terminal
npm run flask-dev

# 2. terminal
npm run next-dev
```

## Documentation

The Fumadocs documentation portal is **English-only** and available at `/en/docs/overview` (non-English portal URLs such as `/de/docs/...` permanently redirect to `/en/docs/...`). It is separated by audience:

- **User Guide:** task-oriented product guidance in English.
- **Developer Guide:** architecture, engineering practices, REST reference, and generated TypeScript and Python backend API documentation in English.

The in-app quick help page remains available in English and German at `/en/docs` and `/de/docs`.

```bash
# regenerate the public TypeScript and Python API references
npm run docs:api

# regenerate the API references and start Next.js locally
npm run docs:dev

# regenerate API docs, lint hand-written docs, and run TypeScript & TSDoc checks
npm run docs:check
```


## Local Start from a Production Build

Build the Next.js frontend (which also regenerates API docs), then start it together with the local Flask backend. The backend startup also starts the database container, as in `npm run dev`:

```bash
npm run build
npm run start
```

## Docker

### Dockerize the Application

```bash
# build & run the application
npm run docker
```

### Optional Docker Commands

#### Start containers

```bash
# start the already built containers
npm run docker-run
```

#### Force a clean rebuild of the images and run containers

```bash
# clean rebuild & run
npm run docker-noCache
```

#### Individually build & run Docker containers

```bash
# build containers
docker compose build icv-database
docker compose build icv-backend
docker compose build icv-frontend

# run containers (each in an individual terminal; icv-backend depends on icv-database and icv-redis)
docker compose up icv-database
docker compose up icv-redis
docker compose up icv-backend
docker compose up icv-frontend
```

## Inspect the Database

```bash
# start the database and the read-only pgweb browser
npm run db-view
```

The database browser opens at [http://127.0.0.1:8081](http://127.0.0.1:8081). It is bound to the local machine and is not started by the regular `docker compose up` command.

## License

This project is licensed under the **GNU GPL-3.0 License** - see the [LICENSE](LICENSE) file for details.

Copyright (c) 2026 ICV Contributors

## Funding

This project is funded by the Federal Ministry of Health (BMG) under grant No. 2523DAT400 (project: AI-DAVis PANDEMICS)

<img src="public/BMG_Logo.svg" alt="Federal Ministry of Health Logo" width="150" style="background:white;padding:0px;border-radius:4px">

For more information about the project and funding, see: [AI-DAVis PANDEMICS](https://www.bundesgesundheitsministerium.de/ministerium/ressortforschung/handlungsfelder/digitalisierung/ai-davis-pandemics.html)

### Third-Party Licenses

This project uses many open-source libraries and components. For a comprehensive list of all dependencies and their licenses, see [DEPENDENCIES.md](DEPENDENCIES.md).

**Key Dependencies Highlights:**
- **Frontend:** React, Next.js, Tailwind CSS (MIT / Apache-2.0)
- **Backend:** Flask, NumPy (BSD-3-Clause); Gunicorn, Redis client (MIT); psycopg (LGPL-3.0)
- **UI & Visualization Components:** Radix UI, Recharts, D3, Leaflet, deck.gl, Mol*
- **Icons:** Font Awesome (CC BY 4.0), Game Icons (CC BY 3.0)
- **Utilities:** Swapy (GPL-3.0), pgweb (MIT, development only)

