"""Run: python -m pytest -q"""

import hashlib
import sqlite3
import sys
from pathlib import Path

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

import agent  # noqa: E402
import chat  # noqa: E402
import generate_data  # noqa: E402
import model  # noqa: E402
import store  # noqa: E402


@pytest.fixture(scope="session")
def world(tmp_path_factory):
    """Fresh synthetic data in a temporary folder, and one nightly run for tenant alpha."""
    folder = tmp_path_factory.mktemp("data")
    store.DATA = folder
    generate_data.main()
    run = agent.nightly("alpha", log=lambda *_: None)
    return {"folder": folder, "run": run, "alpha": store.Tenant("alpha"), "beta": store.Tenant("beta")}


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_baselines_cannot_change(world):
    with sqlite3.connect(world["alpha"].folder / "approved.db") as db, pytest.raises(sqlite3.DatabaseError, match="cannot be changed"):
        db.execute("UPDATE baselines SET budget = 1 WHERE version = 1")
    with sqlite3.connect(world["alpha"].folder / "approved.db") as db, pytest.raises(sqlite3.DatabaseError, match="cannot be deleted"):
        db.execute("DELETE FROM baselines")


def test_agent_reads_approved_data_read_only(world):
    with world["alpha"].approved() as db, pytest.raises(sqlite3.OperationalError, match="readonly"):
        db.execute("DELETE FROM expenditures")


def test_nightly_run_does_not_touch_approved_data_and_keeps_decisions(world):
    t = world["alpha"]
    before = digest(t.folder / "approved.db")
    first = t.ai_table("actions").iloc[0]
    agent.decide(t, first["action_id"], "Rejected", {"name": "Tester"})
    agent.nightly("alpha", log=lambda *_: None)
    assert digest(t.folder / "approved.db") == before
    again = t.ai_table("actions").set_index("action_id").loc[first["action_id"]]
    assert again["status"] == "Rejected" and again["decided_by"] == "Tester"


def test_tenants_are_kept_apart(world):
    for bad in ("../alpha", "alpha/../beta", "", "ALPHA", "gamma"):
        with pytest.raises(PermissionError):
            store.Tenant(bad)
    user = store.login("pm.beta", "demo123")
    assert user["tenant"] == "beta" and store.login("pm.beta", "wrong") is None
    assert store.Tenant(user["tenant"]).folder != world["alpha"].folder
    assert world["beta"].ai_table("project_forecasts").empty  # alpha's run wrote nothing for beta


def test_features_use_only_the_past(world):
    data = world["alpha"].load()
    bundles = model.by_project(data)
    pid = data["projects"][data["projects"]["status"] == "Completed"]["project_id"].iloc[0]
    bundle = bundles[pid]
    day = bundle["pm"]["as_of"].iloc[2]
    before, _ = model.features(model.state(bundle, day), bundle, day)
    bundle["spend"] = pd.concat([bundle["spend"], pd.DataFrame({"activity_id": [bundle["acts"]["activity_id"].iloc[-1]], "date": [day + pd.Timedelta(days=1)],
                                                                "amount": [9e9], "project_id": [pid]})])
    bundle["progress"] = bundle["progress"].assign(percent=lambda d: d["percent"].where(d["date"] <= day, 100))
    after, _ = model.features(model.state(bundle, day), bundle, day)
    pd.testing.assert_frame_equal(before[model.NUMBERS], after[model.NUMBERS])


def test_activities_add_up_to_milestones_and_project(world):
    t, day = world["alpha"], pd.Timestamp(store.TODAY)
    projects = t.ai_table("project_forecasts")
    projects = projects[projects["latest"] == 1].set_index("project_id")
    acts, ms = t.ai_table("activity_forecasts"), t.ai_table("milestone_forecasts")
    assert (acts["as_of"] == day).all()
    by_project = acts.groupby("project_id")["ai_final"].sum()
    assert (by_project - projects["ai_final"]).abs().max() < 1
    assert (ms.groupby("project_id")["ai_final"].sum() - by_project).abs().max() < 1
    assert ((projects["ai_low"] <= projects["ai_final"]) & (projects["ai_final"] <= projects["ai_high"])).all()


def test_scores_compare_pm_and_ai_at_the_same_checkpoints(world):
    table = world["alpha"].ai_table("evaluation")
    pm = world["alpha"].load()["pm_forecasts"]
    joined = table.merge(pm, on=["project_id", "as_of"], how="left")
    assert joined["final_forecast"].notna().all() and (joined["final_forecast"] == joined["pm_final"]).all()
    projects = world["alpha"].load()["projects"].set_index("project_id")
    done = projects[projects["status"] == "Completed"]["start_date"]
    tested = done.loc[table["project_id"].unique()]
    assert tested.min() >= done.drop(tested.index).max()  # the test projects are the newest ones


def test_a_delay_with_spare_time_does_not_move_the_finish(world):
    data = world["alpha"].load()
    bundle = model.by_project(data)[data["projects"][data["projects"]["status"] == "Active"]["project_id"].iloc[0]]
    day = pd.Timestamp(store.TODAY)
    a = model.state(bundle, day)
    a = a.assign(started=False, finished=False, actual_start=pd.NaT, actual_end=pd.NaT)
    ratio = {x: 1.0 for x in a["activity_id"]}
    _, base = model.schedule(a, day, ratio)
    test_planning = a[a["name"] == "Test planning"]["activity_id"].iloc[0]  # runs beside development
    backend = a[a["name"] == "Backend development"]["activity_id"].iloc[0]  # on the critical path
    assert max(model.schedule(a, day, ratio, {test_planning: 3})[1].values()) == max(base.values())
    assert max(model.schedule(a, day, ratio, {backend: 3})[1].values()) > max(base.values())


def test_chat_answers_from_data(world):
    t = world["alpha"]
    latest = t.ai_table("project_forecasts")
    pid = latest[latest["latest"] == 1]["project_id"].iloc[0]
    assert "AI forecast" in chat.answer(t, f"Why is {pid} over budget?")
    assert "could not tell" in chat.answer(t, "hello")
    assert "has not run yet" in chat.answer(world["beta"], "Which projects are red?")
