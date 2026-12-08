# Maintainer interview script

About 20 minutes. Aim: 10 interviews. If fewer than 3 want a trial, stop before Phase 3b.

Ask about what happened, not what they think they would do. Do not describe the product until question 7.

## Their situation

1. Roughly how many outside pull requests did you get last month? How many did you review?
2. Tell me about the last one that wasted your time. What happened?
3. Tell me about the last good one from a stranger. How did you notice it?
4. How do you decide what to review next?

## What they have tried

5. What have you done to cut the load (templates, bots, labels, closing to outsiders)? What worked, what did not?
6. What rules must an outside PR meet today? Are they written down? (Link them; the backtest needs them.)

## The idea

Say: "A GitHub App checks outside PRs against your own rules, tells the author what is missing, and keeps a short list of ready ones. It never closes a PR."

7. What would make you turn it off?
8. Which of these would you enable: linked accepted issue, size limit, protected paths, required CI checks, tests changed, AI-use disclosure, competing-PR warning?
9. Who should skip it?
10. How many PRs would you want in the ready list at once?

## The ask

11. May we run a backtest on your past PRs and go through the held ones with you?
12. Would you try it in observe mode (no comments, no labels) for 4 weeks?

Only a clear yes to question 12 counts towards the 3.

## Notes per interview

- Project, date:
- Outside PRs per month / reviewed:
- Written rules (link):
- Deal-breakers:
- Backtest: yes / no
- Trial: yes / no
