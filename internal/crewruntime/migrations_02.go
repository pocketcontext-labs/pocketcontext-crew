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
}
