"""Offline workflow contract checks. Requires PyYAML; never invokes Fly or Docker."""
import pathlib
import subprocess
import unittest

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]


class StagingWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.text = (ROOT / ".github/workflows/staging.yml").read_text()
        # BaseLoader preserves GitHub's `on` key rather than YAML 1.1 booleans.
        self.workflow = yaml.load(self.text, Loader=yaml.BaseLoader)
        self.jobs = self.workflow["jobs"]

    def test_deploy_is_gated_and_serialized(self):
        deploy = self.jobs["deploy"]
        self.assertEqual(deploy["needs"], "checks")
        self.assertEqual(deploy["environment"], "staging")
        self.assertEqual(deploy["if"], "github.ref == 'refs/heads/staging' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')")
        self.assertEqual(deploy["concurrency"], {"group": "fly-staging-deploy", "cancel-in-progress": "false"})
        self.assertEqual(self.workflow["on"]["push"]["branches"], ["staging"])
        self.assertNotIn("pull_request_target", self.workflow["on"])
        self.assertEqual(self.workflow["permissions"], {"contents": "read"})

    def test_remote_build_and_step_only_credentials(self):
        steps = self.jobs["deploy"]["steps"]
        self.assertIn("valid staging environment FLY_APP", steps[0]["run"])
        token_steps = [step for step in steps if "FLY_API_TOKEN" in step.get("env", {})]
        self.assertEqual(len(token_steps), 1)
        self.assertIn('test -n "$FLY_API_TOKEN"', token_steps[0]["run"])
        self.assertIn('flyctl deploy --remote-only --app "$FLY_APP" --config fly.staging.toml --ha=false', token_steps[0]["run"])
        self.assertEqual(self.text.count("secrets."), 1)
        for removed in ["upload-artifact", "download-artifact", "docker save", "docker push", "auth docker", "--image", "DOCKER_CONFIG"]:
            self.assertNotIn(removed, self.text)
        checks = str(self.jobs["checks"])
        self.assertNotIn("secrets.", checks)
        self.assertNotIn("environment", self.jobs["checks"])
        self.assertIn("scripts/staging_smoke.sh", checks)

    def test_all_embedded_shell_parses(self):
        count = 0
        for job in self.jobs.values():
            for step in job["steps"]:
                if "run" in step:
                    subprocess.run(["bash", "-n"], input=step["run"], text=True, check=True)
                    count += 1
        self.assertEqual(count, 4)


if __name__ == "__main__":
    unittest.main()
