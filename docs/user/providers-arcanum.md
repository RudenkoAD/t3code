# Arcanum reviews

In **Settings → Source control**, expand **Arcanum** and save an OAuth token for the connected server environment. You can enter the token or select a configured secret provider. If the field is empty, T3 Code uses `ARC_OAUTH_TOKEN` from the server environment.

Open a linked review in T3 Code to see its status and merge checks. **Ship** approves the current iteration. Choose **More review actions → Start checks (low priority)** to request CI for the current iteration. Arcanum schedules these checks when spare capacity is available. To run the **Essential** preset, choose **More review actions → Open Essential checks in Arcanum**, select **Essential** in the in-app browser, and choose **Run now**. From the pull request list, select the thread where you want the browser to open. Arcanum lets you choose a preset once per iteration.

You can wait for the checks or choose **More review actions → Deselect optional checks** to turn off requirements that Arcanum allows you to disable. T3 submits `-` for each check that requires a reason. Review approval stays enabled. **Merge when ready** asks Arcanum to merge once its remaining requirements pass. You can cancel auto-merge while the review is open.
