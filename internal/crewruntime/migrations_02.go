package crewruntime

import (
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"
)

var releaseLabelRe = regexp.MustCompile(`^release-.{1,32}$`)

func init() {
	// 18. 1801400000_crew_artifacts.js
	core.AppMigrations.Register(func(app core.App) error {
		c := core.NewBaseCollection("crew_artifacts")
		c.Fields.Add(&core.TextField{Name: "title", Max: 300, Required: true})
		c.Fields.Add(&core.TextField{Name: "body", Max: 200000})
		c.Fields.Add(&core.JSONField{Name: "sources", MaxSize: 65536})
		c.Fields.Add(&core.SelectField{Name: "status", Values: []string{"draft", "published", "revoked"}, MaxSelect: 1, Required: true})
		c.Fields.Add(&core.TextField{Name: "published_title", Max: 300})
		c.Fields.Add(&core.TextField{Name: "published_body", Max: 200000})
		c.Fields.Add(&core.JSONField{Name: "published_files", MaxSize: 65536})
		c.Fields.Add(&core.TextField{Name: "published_at", Max: 100})
		c.Fields.Add(&core.TextField{Name: "published_by", Max: 2000})
		c.Fields.Add(migIntField("published_revision"))
		c.Fields.Add(&core.TextField{Name: "revoked_at", Max: 100})
		c.Fields.Add(&core.TextField{Name: "revoked_by", Max: 2000})
		c.Fields.Add(&core.TextField{Name: "token", Max: 64, Hidden: true})
		c.Fields.Add(migIntField("view_count"))
		c.Fields.Add(&core.TextField{Name: "last_viewed_at", Max: 100})
		c.Fields.Add(&core.TextField{Name: "created_by_agent", Max: 200})
		c.Fields.Add(&core.TextField{Name: "actor", Max: 2000})
		c.Fields.Add(&core.NumberField{Name: "revision", Min: f64ptr(1), OnlyInt: true, Required: true})
		c.Fields.Add(&core.AutodateField{Name: "created", OnCreate: true})
		c.Fields.Add(&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true})
		c.Indexes = types.JSONArray[string]{
			"CREATE UNIQUE INDEX crew_artifact_token ON crew_artifacts(token) WHERE token != ''",
		}
		if err := app.Save(c); err != nil {
			return err
		}
		attachments, err := app.FindCollectionByNameOrId("crew_attachments")
		if err != nil {
			return err
		}
		if kind, ok := attachments.Fields.GetByName("parent_kind").(*core.SelectField); ok {
			kind.Values = []string{"task", "note", "artifact"}
		}
		return app.Save(attachments)
	}, func(app core.App) error {
		return errors.New("Restore a verified complete backup; artifacts cannot be rolled back live")
	}, "1801400000_crew_artifacts.js")

	// 19. 1801500000_crew_session_instructions.js
	core.AppMigrations.Register(func(app core.App) error {
		agentsCol, err := app.FindCollectionByNameOrId("crew_agents")
		if err != nil {
			return err
		}
		c := core.NewBaseCollection("crew_session_revisions")
		c.Fields.Add(&core.RelationField{
			Name:          "agent",
			CollectionId:  agentsCol.Id,
			MaxSelect:     1,
			Required:      true,
			CascadeDelete: false,
		})
		c.Fields.Add(&core.TextField{Name: "instructions", Max: 100000})
		c.Fields.Add(&core.BoolField{Name: "is_default"})
		c.Fields.Add(&core.TextField{Name: "actor", Max: 2000})
		c.Fields.Add(&core.TextField{Name: "reported_agent", Max: 200})
		c.Fields.Add(&core.TextField{Name: "reason", Max: 2000})
		c.Fields.Add(&core.NumberField{Name: "revision", Min: f64ptr(1), OnlyInt: true, Required: true})
		c.Fields.Add(&core.AutodateField{Name: "created", OnCreate: true})
		c.Fields.Add(&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true})
		c.Indexes = types.JSONArray[string]{
			"CREATE UNIQUE INDEX crew_session_version ON crew_session_revisions(agent,revision)",
		}
		return app.Save(c)
	}, func(app core.App) error {
		return errors.New("Restore a verified complete backup; session instruction revisions cannot be rolled back live")
	}, "1801500000_crew_session_instructions.js")

	// 20. 1801600000_crew_artifact_lifecycle.js
	core.AppMigrations.Register(func(app core.App) error {
		artifacts, err := app.FindCollectionByNameOrId("crew_artifacts")
		if err != nil {
			return err
		}
		artifacts.Fields.Add(&core.TextField{Name: "expires_at", Max: 100})
		artifacts.Fields.Add(&core.TextField{Name: "replaces", Max: 15})
		artifacts.Fields.Add(&core.BoolField{Name: "archived"})
		artifacts.Fields.Add(&core.TextField{Name: "archived_at", Max: 100})
		artifacts.Fields.Add(&core.TextField{Name: "archived_by", Max: 2000})
		return app.Save(artifacts)
	}, func(app core.App) error {
		return errors.New("Restore a verified complete backup; artifact expiry, updates and archiving cannot be rolled back live")
	}, "1801600000_crew_artifact_lifecycle.js")

	// 21. 1801700000_crew_task_release_labels.js
	core.AppMigrations.Register(func(app core.App) error {
		var rows []struct {
			ID      string `db:"id"`
			Release string `db:"release"`
			Labels  string `db:"labels"`
		}
		if err := app.DB().NewQuery("SELECT id, COALESCE(release,'') AS release, COALESCE(labels,'') AS labels FROM crew_tasks WHERE TRIM(COALESCE(release,''))!=''").All(&rows); err != nil {
			return err
		}
		for _, row := range rows {
			var labels []string
			if row.Labels != "" {
				var parsed []string
				if err := json.Unmarshal([]byte(row.Labels), &parsed); err == nil {
					labels = parsed
				}
			}
			label := "release-" + strings.TrimSpace(row.Release)
			if slices.Contains(labels, label) {
				continue
			}
			labels = append(labels, label)
			raw, err := json.Marshal(labels)
			if err != nil {
				return err
			}
			if _, err := app.DB().NewQuery("UPDATE crew_tasks SET labels={:labels}, revision=revision+1 WHERE id={:id}").
				Bind(dbx.Params{"labels": string(raw), "id": row.ID}).Execute(); err != nil {
				return err
			}
		}
		tasks, err := app.FindCollectionByNameOrId("crew_tasks")
		if err != nil {
			return err
		}
		tasks.Fields.RemoveByName("release")
		return app.Save(tasks)
	}, func(app core.App) error {
		tasks, err := app.FindCollectionByNameOrId("crew_tasks")
		if err != nil {
			return err
		}
		tasks.Fields.Add(&core.TextField{Name: "release", Max: 32})
		if err := app.Save(tasks); err != nil {
			return err
		}
		var rows []struct {
			ID     string `db:"id"`
			Labels string `db:"labels"`
		}
		if err := app.DB().NewQuery("SELECT id, COALESCE(labels,'') AS labels FROM crew_tasks WHERE labels LIKE '%release-%'").All(&rows); err != nil {
			return err
		}
		for _, row := range rows {
			var labels []any
			if row.Labels != "" {
				_ = json.Unmarshal([]byte(row.Labels), &labels)
			}
			var found []string
			for _, x := range labels {
				if s, ok := x.(string); ok && releaseLabelRe.MatchString(s) {
					found = append(found, s)
				}
			}
			if len(found) == 0 {
				continue
			}
			rel := found[len(found)-1][len("release-"):]
			if _, err := app.DB().NewQuery("UPDATE crew_tasks SET release={:release} WHERE id={:id}").
				Bind(dbx.Params{"release": rel, "id": row.ID}).Execute(); err != nil {
				return err
			}
		}
		return nil
	}, "1801700000_crew_task_release_labels.js")

	// 22. 1801800000_crew_session_guide_setting.js
	core.AppMigrations.Register(func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.Add(&core.BoolField{Name: "session_guide_off"})
		return app.Save(settings)
	}, func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.RemoveByName("session_guide_off")
		return app.Save(settings)
	}, "1801800000_crew_session_guide_setting.js")

	// 23. 1801900000_crew_reader_preferences.js
	core.AppMigrations.Register(func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.Add(&core.TextField{Name: "language", Max: 8})
		settings.Fields.Add(&core.JSONField{Name: "agent_tap", MaxSize: 65536})
		return app.Save(settings)
	}, func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.RemoveByName("language")
		settings.Fields.RemoveByName("agent_tap")
		return app.Save(settings)
	}, "1801900000_crew_reader_preferences.js")

	// 24. 1802000000_crew_hidden_help.js
	core.AppMigrations.Register(func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.Add(&core.JSONField{Name: "hidden_help", MaxSize: 16384})
		return app.Save(settings)
	}, func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.RemoveByName("hidden_help")
		return app.Save(settings)
	}, "1802000000_crew_hidden_help.js")

	// 25. 1802100000_crew_review_selection.js
	core.AppMigrations.Register(func(app core.App) error {
		reviews, err := app.FindCollectionByNameOrId("crew_reviews")
		if err != nil {
			return err
		}
		if draft, ok := reviews.Fields.GetByName("draft").(*core.TextField); ok {
			draft.Required = false
		}
		reviews.Fields.Add(&core.SelectField{Name: "selection", Values: []string{"any", "one"}, MaxSelect: 1})
		reviews.Fields.Add(&core.TextField{Name: "recipient", Max: 200})
		if err := app.Save(reviews); err != nil {
			return err
		}
		_, err = app.DB().NewQuery("UPDATE crew_reviews SET selection = 'any' WHERE selection = ''").Execute()
		return err
	}, func(app core.App) error {
		return errors.New("Restore the complete pre-upgrade backup to roll back review selection")
	}, "1802100000_crew_review_selection.js")

	// 26. 1802200000_crew_task_draft_options.js
	core.AppMigrations.Register(func(app core.App) error {
		tasks, err := app.FindCollectionByNameOrId("crew_tasks")
		if err != nil {
			return err
		}
		tasks.Fields.Add(&core.JSONField{Name: "draft_options", MaxSize: 1048576})
		tasks.Fields.Add(&core.SelectField{Name: "draft_selection", Values: []string{"any", "one"}, MaxSelect: 1})
		tasks.Fields.Add(&core.TextField{Name: "draft_recipient", Max: 200})
		if err := app.Save(tasks); err != nil {
			return err
		}
		if _, err := app.DB().NewQuery("UPDATE crew_tasks SET draft_options = '[]', draft_selection = 'any'").Execute(); err != nil {
			return err
		}
		_, err = app.DB().NewQuery(`
			UPDATE crew_tasks AS t SET (draft_options, draft_selection, draft_recipient) = (
				SELECT CASE WHEN json_type(r.options) = 'array' THEN r.options ELSE '[]' END,
				       CASE WHEN r.selection = 'one' THEN 'one' ELSE 'any' END, r.recipient
				FROM crew_reviews AS r WHERE r.task = t.id AND r.status = 'pending'
				ORDER BY r.created DESC, r.id DESC LIMIT 1
			) WHERE EXISTS (SELECT 1 FROM crew_reviews AS r WHERE r.task = t.id AND r.status = 'pending')
		`).Execute()
		return err
	}, func(app core.App) error {
		return errors.New("Restore the complete pre-upgrade backup to roll back task draft options")
	}, "1802200000_crew_task_draft_options.js")

	// 27. 1802300000_crew_agent_startup.js
	core.AppMigrations.Register(func(app core.App) error {
		agents, err := app.FindCollectionByNameOrId("crew_agents")
		if err != nil {
			return err
		}
		agents.Fields.Add(&core.BoolField{Name: "startup_disabled"})
		return app.Save(agents)
	}, func(app core.App) error {
		return errors.New("Restore the complete pre-upgrade backup to roll back agent startup settings")
	}, "1802300000_crew_agent_startup.js")

	// 28. 1802400000_crew_session_templates.js
	core.AppMigrations.Register(func(app core.App) error {
		revisions, err := app.FindCollectionByNameOrId("crew_session_revisions")
		if err != nil {
			return err
		}
		revisions.Fields.Add(&core.SelectField{Name: "template_kind", Values: []string{"external", "bot"}, MaxSelect: 1, Hidden: true})
		return app.Save(revisions)
	}, func(app core.App) error {
		return errors.New("Restore the complete pre-upgrade backup to roll back session templates")
	}, "1802400000_crew_session_templates.js")

	// 29. 1802500000_crew_agent_context_instructions.js
	core.AppMigrations.Register(func(app core.App) error {
		return migUpgradeManagedInstructions(app, migrationCanonicalInstructions["1802500000_crew_agent_context_instructions.js"], "agent_context_instructions_upgrade", true)
	}, func(app core.App) error {
		return errors.New("Restore a verified complete backup; managed instruction history cannot be removed live")
	}, "1802500000_crew_agent_context_instructions.js")

	// 30. 1802600000_crew_owner_completion.js
	core.AppMigrations.Register(func(app core.App) error {
		return migUpgradeManagedInstructions(app, migrationCanonicalInstructions["1802600000_crew_owner_completion.js"], "owner_completion_instructions_upgrade", true)
	}, func(app core.App) error {
		return errors.New("Restore a verified complete backup; managed instruction history cannot be removed live")
	}, "1802600000_crew_owner_completion.js")

	// 31. 1802700000_crew_instance_line.js
	core.AppMigrations.Register(func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.Add(&core.BoolField{Name: "instance_line_visible"})
		settings.Fields.Add(&core.TextField{Name: "instance_line_color", Max: 7})
		return app.Save(settings)
	}, func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.RemoveByName("instance_line_visible")
		settings.Fields.RemoveByName("instance_line_color")
		return app.Save(settings)
	}, "1802700000_crew_instance_line.js")

	// 32. 1802800000_crew_task_delegation.js
	core.AppMigrations.Register(func(app core.App) error {
		tasks, err := app.FindCollectionByNameOrId("crew_tasks")
		if err != nil {
			return err
		}
		tasks.Fields.Add(&core.TextField{Name: "delegation_parent", Max: 15})
		tasks.AddIndex("idx_crew_delegation_parent", false, "delegation_parent", "delegation_parent != ''")
		return app.Save(tasks)
	}, func(app core.App) error {
		tasks, err := app.FindCollectionByNameOrId("crew_tasks")
		if err != nil {
			return err
		}
		tasks.RemoveIndex("idx_crew_delegation_parent")
		tasks.Fields.RemoveByName("delegation_parent")
		return app.Save(tasks)
	}, "1802800000_crew_task_delegation.js")

	// 33. 1802900000_crew_internal_completion.js
	core.AppMigrations.Register(func(app core.App) error {
		canonical := migrationCanonicalInstructions["1802900000_crew_internal_completion.js"]
		configs, err := app.FindRecordsByFilter("crew_webhook_configs", "scope='global'", "", 0, 0)
		if err != nil {
			return err
		}
		for _, c := range configs {
			current := c.GetString("instructions")
			if c.GetBool("enabled") ||
				c.GetString("agent") != "" ||
				c.GetString("url") != "" ||
				c.GetString("routine_ref") != "" ||
				c.GetString("test_event_id") != "" ||
				c.GetInt("applied_revision") != 0 ||
				security.SHA256(current) != "2a897d65546d199bfebf5cb886c15d11883c6f85acf55b93ebad832ebe43efce" {
				continue
			}
			c.Set("previous_instructions", current)
			c.Set("instructions", canonical)
			c.Set("managed_hash", security.SHA256(canonical))
			c.Set("instruction_revision", c.GetInt("instruction_revision")+1)
			c.Set("revision", c.GetInt("revision")+1)
			if err := app.Save(c); err != nil {
				return err
			}
		}
		return nil
	}, func(app core.App) error {
		return errors.New("Restore a verified complete backup; managed instruction history cannot be removed live")
	}, "1802900000_crew_internal_completion.js")

	// 34. 1803000000_crew_mcp_redirects.js
	core.AppMigrations.Register(func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.Add(&core.JSONField{Name: "mcp_redirect_exceptions", MaxSize: 65536})
		return app.Save(settings)
	}, func(app core.App) error {
		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.RemoveByName("mcp_redirect_exceptions")
		return app.Save(settings)
	}, "1803000000_crew_mcp_redirects.js")

	// 35. 1803100000_crew_agent_identity.js
	// One-way cutover: unify agent brief + session_revisions into crew_agents.instructions
	// + crew_agent_revisions, retire kind (human/external/bot) and startup_disabled,
	// move per-agent webhook enablement to crew_webhook_mappings.enabled, and clean
	// retired settings (session_guide_off, agent_tap).
	core.AppMigrations.Register(func(app core.App) error {
		// 1. Add enabled flag to crew_webhook_mappings.
		mappingsCol, err := app.FindCollectionByNameOrId("crew_webhook_mappings")
		if err != nil {
			return err
		}
		mappingsCol.Fields.Add(&core.BoolField{Name: "enabled"})
		if err := app.Save(mappingsCol); err != nil {
			return err
		}

		// 2. Snapshot legacy agent rows before mutating schema.
		type legacyAgent struct {
			ID              string `db:"id"`
			Name            string `db:"name"`
			Brief           string `db:"brief"`
			Kind            string `db:"kind"`
			StartupDisabled bool   `db:"startup_disabled"`
			Archived        bool   `db:"archived"`
			Revision        int    `db:"revision"`
		}
		var agents []legacyAgent
		if err := app.DB().NewQuery(
			"SELECT id, COALESCE(name,'') AS name, COALESCE(brief,'') AS brief, COALESCE(kind,'') AS kind, COALESCE(startup_disabled,0) AS startup_disabled, COALESCE(archived,0) AS archived, COALESCE(revision,1) AS revision FROM crew_agents",
		).All(&agents); err != nil {
			return err
		}
		agentsByID := make(map[string]legacyAgent, len(agents))
		for _, a := range agents {
			agentsByID[a.ID] = a
		}

		// 3. Migrate webhook mapping enablement from legacy kind + startup_disabled.
		mappings, err := app.FindRecordsByFilter("crew_webhook_mappings", "", "", 0, 0)
		if err != nil {
			return err
		}
		for _, m := range mappings {
			ag, ok := agentsByID[m.GetString("agent")]
			active := ok && !ag.Archived && (ag.Kind == "" || ag.Kind == "bot") && !ag.StartupDisabled && strings.TrimSpace(m.GetString("bot_ref")) != ""
			m.Set("enabled", active)
			if err := app.Save(m); err != nil {
				return err
			}
		}

		// 4. Archive any retired human agents so historical task/event links stay intact.
		now := nowISO()
		for _, a := range agents {
			if a.Kind == "human" && !a.Archived {
				if _, err := app.DB().NewQuery(
					"UPDATE crew_agents SET archived=1, archived_at={:at}, archived_by='migration:retire_human' WHERE id={:id}",
				).Bind(dbx.Params{"at": now, "id": a.ID}).Execute(); err != nil {
					return err
				}
			}
		}

		// 5. Read legacy crew_session_revisions before dropping it.
		type legacySessionRev struct {
			Agent         string `db:"agent"`
			Instructions  string `db:"instructions"`
			IsDefault     bool   `db:"is_default"`
			Actor         string `db:"actor"`
			ReportedAgent string `db:"reported_agent"`
			Reason        string `db:"reason"`
			Revision      int    `db:"revision"`
		}
		sessionRevsByAgent := map[string][]legacySessionRev{}
		if _, err := app.FindCollectionByNameOrId("crew_session_revisions"); err == nil {
			var srows []legacySessionRev
			if err := app.DB().NewQuery(
				"SELECT agent, COALESCE(instructions,'') AS instructions, COALESCE(is_default,0) AS is_default, COALESCE(actor,'') AS actor, COALESCE(reported_agent,'') AS reported_agent, COALESCE(reason,'') AS reason, COALESCE(revision,1) AS revision FROM crew_session_revisions ORDER BY agent ASC, revision ASC",
			).All(&srows); err != nil {
				return err
			}
			for _, sr := range srows {
				sessionRevsByAgent[sr.Agent] = append(sessionRevsByAgent[sr.Agent], sr)
			}
		}

		// 6. Add instructions to crew_agents and create crew_agent_revisions.
		agentsCol, err := app.FindCollectionByNameOrId("crew_agents")
		if err != nil {
			return err
		}
		agentsCol.Fields.Add(&core.TextField{Name: "instructions", Max: 100000})
		if err := app.Save(agentsCol); err != nil {
			return err
		}

		revCol := core.NewBaseCollection("crew_agent_revisions")
		revCol.Fields.Add(&core.RelationField{
			Name:          "agent",
			CollectionId:  agentsCol.Id,
			MaxSelect:     1,
			Required:      true,
			CascadeDelete: false,
		})
		revCol.Fields.Add(&core.TextField{Name: "name", Required: true, Max: 200})
		revCol.Fields.Add(&core.TextField{Name: "instructions", Max: 100000})
		revCol.Fields.Add(&core.TextField{Name: "actor", Max: 2000})
		revCol.Fields.Add(&core.TextField{Name: "reported_agent", Max: 2000})
		revCol.Fields.Add(&core.TextField{Name: "reason", Max: 2000})
		revCol.Fields.Add(&core.NumberField{Name: "revision", Min: f64ptr(1), OnlyInt: true, Required: true})
		revCol.Fields.Add(&core.AutodateField{Name: "created", OnCreate: true})
		revCol.Fields.Add(&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true})
		revCol.Indexes = types.JSONArray[string]{
			"CREATE UNIQUE INDEX crew_agent_version ON crew_agent_revisions(agent,revision)",
		}
		if err := app.Save(revCol); err != nil {
			return err
		}

		// 7. Merge brief + custom session instructions into crew_agents.instructions and seed crew_agent_revisions.
		for _, a := range agents {
			srows := sessionRevsByAgent[a.ID]
			merged := strings.TrimSpace(a.Brief)
			if len(srows) > 0 {
				latest := srows[len(srows)-1]
				custom := strings.TrimSpace(latest.Instructions)
				if !latest.IsDefault && custom != "" {
					if merged != "" {
						merged = merged + "\n\n" + custom
					} else {
						merged = custom
					}
				}
			}
			var customHistory []legacySessionRev
			for _, sr := range srows {
				if !sr.IsDefault && strings.TrimSpace(sr.Instructions) != "" {
					customHistory = append(customHistory, sr)
				}
			}
			finalRev := a.Revision
			if finalRev < 1 {
				finalRev = 1
			}
			if finalRev <= len(customHistory) {
				finalRev = len(customHistory) + 1
			}
			if _, err := app.DB().NewQuery(
				"UPDATE crew_agents SET instructions={:instructions}, revision={:rev} WHERE id={:id}",
			).Bind(dbx.Params{"instructions": merged, "rev": finalRev, "id": a.ID}).Execute(); err != nil {
				return err
			}
			for i, sr := range customHistory {
				rec := core.NewRecord(revCol)
				rec.Set("agent", a.ID)
				rec.Set("name", a.Name)
				rec.Set("instructions", sr.Instructions)
				rec.Set("actor", sr.Actor)
				rec.Set("reported_agent", sr.ReportedAgent)
				rec.Set("reason", sr.Reason)
				rec.Set("revision", i+1)
				if err := app.Save(rec); err != nil {
					return err
				}
			}
			cur := core.NewRecord(revCol)
			cur.Set("agent", a.ID)
			cur.Set("name", a.Name)
			cur.Set("instructions", merged)
			cur.Set("actor", "migration")
			cur.Set("reason", "Unified agent identity")
			cur.Set("revision", finalRev)
			if err := app.Save(cur); err != nil {
				return err
			}
		}

		// 8. Drop retired crew_session_revisions collection and retired columns.
		if oldSessionCol, err := app.FindCollectionByNameOrId("crew_session_revisions"); err == nil {
			if err := app.Delete(oldSessionCol); err != nil {
				return err
			}
		}
		agentsCol, err = app.FindCollectionByNameOrId("crew_agents")
		if err != nil {
			return err
		}
		agentsCol.Fields.RemoveByName("brief")
		agentsCol.Fields.RemoveByName("kind")
		agentsCol.Fields.RemoveByName("startup_disabled")
		if err := app.Save(agentsCol); err != nil {
			return err
		}

		settings, err := app.FindCollectionByNameOrId("crew_settings")
		if err != nil {
			return err
		}
		settings.Fields.RemoveByName("session_guide_off")
		settings.Fields.RemoveByName("agent_tap")
		if err := app.Save(settings); err != nil {
			return err
		}

		// 9. Upgrade canonical dispatcher instructions to reference agent_context.instructions.
		return migUpgradeManagedInstructions(
			app,
			migrationCanonicalInstructions["1803100000_crew_agent_identity.js"],
			"agent_identity_instructions_upgrade",
			true,
		)
	}, func(app core.App) error {
		return errors.New("Restore a complete pre-upgrade backup; agent identity cutover is one-way")
	}, "1803100000_crew_agent_identity.js")

	// 36. 1803200000_crew_direct_enable.js
	core.AppMigrations.Register(func(app core.App) error {
		if err := migUpgradeManagedInstructions(
			app,
			migrationCanonicalInstructions["1803200000_crew_direct_enable.js"],
			"direct_enable_instructions_upgrade",
			true,
		); err != nil {
			return err
		}
		// Enable owner comment wakes by default on installs still holding the
		// previous 7-item default subscription list.
		c, err := app.FindFirstRecordByFilter("crew_webhook_configs", "scope='global'")
		if err != nil || c == nil {
			return nil
		}
		subs := whJSONStrings(c, "subscriptions")
		prevDefault := []string{"created", "assigned", "reassigned", "ready", "reopened", "review_outcome", "catch_up"}
		if len(subs) == len(prevDefault) {
			same := true
			for i := range prevDefault {
				if subs[i] != prevDefault[i] {
					same = false
					break
				}
			}
			if same {
				c.Set("subscriptions", append(prevDefault, "comment"))
				return app.Save(c)
			}
		}
		return nil
	}, func(app core.App) error {
		return nil
	}, "1803200000_crew_direct_enable.js")
}
