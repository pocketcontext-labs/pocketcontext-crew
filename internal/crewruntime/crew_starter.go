package crewruntime

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

type starterRole struct {
	name    string
	purpose string
}

var starterCrewRoles = []starterRole{
	{name: "Build", purpose: "Product plans, priorities and technical decisions."},
	{name: "Deploy", purpose: "Release preparation and deployment decisions."},
	{name: "Design", purpose: "Brand, voice and visual direction."},
	{name: "Learn", purpose: "Research, trusted sources and useful findings."},
	{name: "Network", purpose: "Audience, messaging, outreach and posting voice."},
}

// crewStarterSetup creates or restores the five starter agents, their buckets,
// and missing "About this bucket" introductions in a single SQLite transaction.
func crewStarterSetup(
	app core.App,
	b map[string]any,
	apply func(app core.App, b map[string]any, delegationParent *core.Record) error,
	resultPtr *map[string]any,
) (map[string]any, error) {
	d, _ := asMap(b["data"])
	if err := crewOnlyKeys(d, []string{}); err != nil {
		return nil, err
	}

	existingAgents, err := app.FindRecordsByFilter("crew_agents", "", "", 0, 0)
	if err != nil {
		return nil, err
	}
	existingBuckets, err := app.FindRecordsByFilter("crew_buckets", "", "", 0, 0)
	if err != nil {
		return nil, err
	}
	existingNotes, err := app.FindRecordsByFilter("crew_notes", "", "", 0, 0)
	if err != nil {
		return nil, err
	}

	agentsByName := make(map[string]*core.Record, len(existingAgents))
	agentNamesByID := make(map[string]string, len(existingAgents))
	for _, a := range existingAgents {
		name := a.GetString("name")
		if _, exists := agentsByName[name]; !exists {
			agentsByName[name] = a
		}
		agentNamesByID[a.Id] = name
	}
	bucketsByName := make(map[string]*core.Record, len(existingBuckets))
	for _, bk := range existingBuckets {
		name := bk.GetString("name")
		if _, exists := bucketsByName[name]; !exists {
			bucketsByName[name] = bk
		}
	}
	hasIntroNote := make(map[string]bool, len(existingNotes))
	for _, n := range existingNotes {
		if n.GetString("title") == "About this bucket" {
			hasIntroNote[n.GetString("bucket")] = true
		}
	}

	subCall := func(action, id string, expectedRev int, data map[string]any) (map[string]any, error) {
		sub := map[string]any{
			"action": action,
			"data":   data,
		}
		if id != "" {
			sub["id"] = id
			sub["expected_revision"] = float64(expectedRev)
		}
		if v, ok := b["reason"]; ok && v != nil {
			sub["reason"] = v
		}
		if err := apply(app, sub, nil); err != nil {
			return nil, err
		}
		return *resultPtr, nil
	}

	agentsOut := make([]map[string]any, 0, len(starterCrewRoles))
	bucketsOut := make([]map[string]any, 0, len(starterCrewRoles))
	notesOut := make([]map[string]any, 0, len(starterCrewRoles))

	for _, role := range starterCrewRoles {
		bucketName := strings.ToUpper(role.name)

		var agentID string
		if existing, ok := agentsByName[role.name]; ok {
			if existing.GetBool("archived") {
				res, err := subCall("agent.update", existing.Id, existing.GetInt("revision"), map[string]any{"archived": false})
				if err != nil {
					return nil, err
				}
				agentsOut = append(agentsOut, res)
			} else {
				agentsOut = append(agentsOut, existing.PublicExport())
			}
			agentID = existing.Id
		} else {
			instructions := fmt.Sprintf(
				"You are %s. Focus on: %s\n\nRead relevant notes in %s before starting. Keep your work clear and concise, save durable decisions and findings in %s, and submit drafts for owner approval before anything is shared or sent.",
				role.name, role.purpose, bucketName, bucketName,
			)
			res, err := subCall("agent.create", "", 0, map[string]any{
				"name":         role.name,
				"instructions": instructions,
			})
			if err != nil {
				return nil, err
			}
			agentsOut = append(agentsOut, res)
			agentID = strField(res, "id")
			agentNamesByID[agentID] = role.name
		}

		var bucketID, bucketPurpose, ownerID string
		if existing, ok := bucketsByName[bucketName]; ok {
			if existing.GetBool("archived") {
				res, err := subCall("bucket.update", existing.Id, existing.GetInt("revision"), map[string]any{"archived": false})
				if err != nil {
					return nil, err
				}
				bucketsOut = append(bucketsOut, res)
			} else {
				bucketsOut = append(bucketsOut, crewBucketExport(app, existing))
			}
			bucketID = existing.Id
			bucketPurpose = existing.GetString("purpose")
			ownerID = existing.GetString("responsible_agent")
		} else {
			res, err := subCall("bucket.create", "", 0, map[string]any{
				"name":              bucketName,
				"purpose":           role.purpose,
				"responsible_agent": agentID,
			})
			if err != nil {
				return nil, err
			}
			bucketsOut = append(bucketsOut, res)
			bucketID = strField(res, "id")
			bucketPurpose = role.purpose
			ownerID = agentID
		}

		if !hasIntroNote[bucketID] {
			ownerName := agentNamesByID[ownerID]
			if ownerID == agentID {
				ownerName = role.name
			}
			responsibility := ""
			if ownerName != "" {
				responsibility = "Responsible agent: " + ownerName + ". "
			}
			purposeText := bucketPurpose
			if purposeText == "" {
				purposeText = role.purpose
			}
			res, err := subCall("note.create", "", 0, map[string]any{
				"bucket": bucketID,
				"title":  "About this bucket",
				"body":   purposeText + "\n\n" + responsibility + "All agents can read this bucket. Save durable decisions and useful findings.",
				"links":  []any{},
			})
			if err != nil {
				return nil, err
			}
			notesOut = append(notesOut, res)
			hasIntroNote[bucketID] = true
		}
	}

	return map[string]any{
		"agents":  agentsOut,
		"buckets": bucketsOut,
		"notes":   notesOut,
	}, nil
}
