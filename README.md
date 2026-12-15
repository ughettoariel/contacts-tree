# Contacts Tree

Interactive visual graph and tree editor for Google Contacts and Apple vCard files, built as a static browser application for GitHub Pages.

## Features

- Graph and focused tree views with drag-and-drop node positioning persisted in `localStorage`.
- Bidirectional relationship editing that updates both contact cards at once with matching reciprocal labels.
- Inline contact card editing and client-side square photo cropping (`512x512` JPEG).
- Direct Google Contacts pull and update through Google Identity Services (`initTokenClient`) and the Google People API, with OAuth access tokens kept strictly in memory.
- vCard 3.0 (`.vcf`) import and export including Apple `X-ABRELATEDNAMES` labels and embedded photos.

## Google Contacts setup

1. Open Google Cloud Console and enable **Google People API**.
2. Configure the OAuth consent screen as External in Testing mode and add your Gmail address as a test user.
3. Create an OAuth 2.0 Client ID of type **Web application** and add your GitHub Pages origin under **Authorized JavaScript origins**, for example `https://ughettoariel.github.io`.
4. Open the hosted app, select **Google**, paste your public Client ID, and sign in.
