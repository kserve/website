# KServe Documentation

Welcome to the source file repository for our documentation on [KServe website](https://kserve.github.io/website/).

## Website

The KServe documentation website is built using [Docusaurus](https://docusaurus.io/).

### View Published Documentation

View all KServe documentation and walk-through our code samples on the [website](https://kserve.github.io/website/).

The KServe website includes versioned docs for recent releases, the KServe blog, links to all community resources, as well as KServe governance and contributor guidelines.

### Run Website Locally

#### Prerequisites
- [Node.js (version 18 or later)](https://nodejs.org/en/download/)
- npm (Node package manager)

#### Steps to Run Locally
1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server:
   ```bash
   npm run start
   ```
By default, a browser window will open at http://localhost:3000.

### Project Structure

- `/blog/` - Contains the blog Markdown files
- `/docs/` - Contains the Markdown files for the documentation
- `/src/` - Non-documentation files like pages or custom React components
- `/src/pages` - Any JSX/TSX/MDX file within this directory will be converted into a website page
- `/static/` - Static directory for assets that will be copied into the root of the final build directory
- `/docusaurus.config.ts` - Configuration file containing the site settings
- `/package.json` - Project dependencies and scripts
- `/sidebars.ts` - Used by the documentation to specify the order of documents in the sidebar

### Documentation Versions for KServe Releases

Each release of the KServe docs is available on the website (starting with 0.11). The releases currently maintained in this repo are served from the versioned snapshots under `/versioned_docs/` (see `versions.json` for the list). Releases earlier than those are frozen on the [archive site](https://kserve.github.io/archive/) (starting from 0.7) and are no longer updated. Take a look at the [release process](https://github.com/kserve/kserve/blob/master/release/RELEASE_PROCESS_v2.md) for more information.

#### Updating Docs for an Existing Release

The versioned docs under `/versioned_docs/version-X.Y/` are frozen snapshots cut at release time and are never regenerated. The `/docs/` directory only feeds the `nightly` (current) version, and the website is built exclusively from the `main` branch — so editing `/docs/` or a release branch does not change an already-published version.

These instructions apply to releases listed in `versions.json` (currently `0.16` through `0.21`). Releases earlier than those are frozen on the [archive site](https://kserve.github.io/archive/) and are not updated through this procedure.

To fix a doc in one of these releases (for example, `0.18`):

1. Edit the file under `/versioned_docs/version-0.18/` — this is the only way to change what users see on the 0.18 site.
2. If the same issue exists in other maintained versions and in `nightly`, apply the same edit separately to those `/versioned_docs/` copies and to `/docs/`.
3. If the change moves a doc to a different path, also update the corresponding entry in `/versioned_sidebars/version-0.18-sidebars.json`.
4. Open a single PR against `main` — no release-branch involvement is needed.

Before opening the PR, run `npm run build` locally to make sure the change does not break the build for the versioned copy.

## Contributing to Docs

We're excited that you're interested in contributing to the KServe documentation! Check out the resources below to get started.

### Getting Started

If you want to contribute a fix or add new content to the documentation, you can navigate through the `/docs` directory or use the `Edit this page` pencil icon on each of the pages of the website.

Before you can contribute, first start by reading the KServe contributor guidelines and learning about our community and requirements. In addition to reading about how to contribute to the docs, you should take a moment to learn about the KServe code of conduct, governance, values, and the KServe working groups and committees.

[KServe community and contributor guidelines](https://kserve.github.io/website/docs/developer-guide).

### Contribution Guidelines

When contributing to the documentation, please keep these guidelines in mind:

- Always use relative links for internal links except for static assets
- Use proper punctuation and capitalization
- Use tip admonition instead of success admonition
- Follow the Docusaurus format for documentation files

## Help and Support

Your help and feedback is always welcome!

If you find an issue, let us know by directly opening an [issue](https://github.com/kserve/website/issues/new/choose) in the repo.

If you have a question that you can't find an answer to, we would also like to hear about that too. In addition to our docs, you can also reach out to the community for assistance.
