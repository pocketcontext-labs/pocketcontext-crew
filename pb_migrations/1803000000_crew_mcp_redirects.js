// Owner-configured exact private-scheme OAuth redirect URIs for native desktop
// MCP clients (for example Cursor's cursor://anysphere.cursor-mcp/oauth/callback).
// Managed only through the owner-browser operation mcp.redirect_exceptions.update.
migrate(
  (app) => {
    const settings = app.findCollectionByNameOrId("crew_settings");
    settings.fields.add(
      new JSONField({ name: "mcp_redirect_exceptions", maxSize: 65536 }),
    );
    app.save(settings);
  },
  (app) => {
    const settings = app.findCollectionByNameOrId("crew_settings");
    settings.fields.removeByName("mcp_redirect_exceptions");
    app.save(settings);
  },
);
