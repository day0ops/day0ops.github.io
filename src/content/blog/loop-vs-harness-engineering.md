---
title: 'Loop Engineering vs Harness Engineering: Which One Is Your Problem?'
date: 2026-06-15
description: 'Harness engineering shapes what an agent can see and do in a single step. Loop engineering shapes how the work converges across many steps. They fail differently, and picking the wrong one to fix wastes a lot of time.'
tags: [ai, agents, agentic-systems, engineering]
severity: primary
---

## Same agent, two different ways to fail

I've asked agents to keep code comments short, constructive and concise. It's written into my instructions file, more than once. It never stuck. What finally fixed it was switching to a more capable model.

The bigger model did fix it. But up to then all I'd done was repeat the same request, and an instruction on its own doesn't check anything. A bigger model is also an expensive way to enforce a style rule.

When an agent lets you down, the instinct is to reword the prompt or upgrade the model. Sometimes that works, but there are usually cheaper things to try first.

There are two other places to look: the harness and the loop. The names get used interchangeably, but they cover different problems, and knowing which one you have saves you from fixing the wrong layer.

## Harness engineering: what surrounds a single step

The harness is everything around the model that isn't the model. An agent is a model plus a harness, and the harness is the part you actually control.

That covers a lot of ground:

- The instructions the agent starts with, including repo-level files like `AGENTS.md` or `CLAUDE.md`
- The tools it can call, and how well those tools are described
- What goes into its context, what gets left out, and what happens when the context fills up
- Permissions and sandboxing, so a bad decision has a small blast radius
- The checks it can run on its own work: tests, linters, type checkers, a build
- Hooks and guardrails that fire whether or not the model remembers the rule

Harness engineering is the work of shaping that environment so the right action is the easy one. The question it answers is: at this moment, what can the agent see, what can it do, and what stops it from doing something dumb?

What sets it apart is how you react to mistakes. When the agent gets something wrong, you change the environment so that kind of mistake can't happen again. If it keeps using the wrong package manager, you write the right one down where it'll read it, or add a hook that blocks the wrong one.

If you've done platform engineering, this will feel familiar. It's the same idea as paved roads, with an agent as the user.

## Loop engineering: what happens across many steps

Loop engineering is about what happens over time. Getting one step right is a different problem from getting a hundred steps to add up to finished work.

At its simplest, a loop is: run the agent, check the result, run it again. That might be the inner cycle of tool calls inside one session. More often when people say "loop engineering" they mean the outer one, where you run an agent against the same goal over and over until it's actually done.

The design decisions here are different from harness decisions:

- **Unit of work.** What does one pass try to accomplish? One task from a list? One failing test?
- **State.** What carries over between passes? A fresh context each time with progress written to files and git, or one long session that keeps accumulating?
- **Verification.** What decides whether a pass made progress? If the only answer is that the agent says so, the loop has nothing to steer by.
- **Stop condition.** When is it done? When does it give up? What's the cap on time and spend?
- **Getting unstuck.** What happens on the third pass that fails the same way?

The question loop engineering answers is: does this work converge, and how do I know?

With a good loop you can walk away and come back to finished work. With a bad one you come back to a pile of commits you can't trust.

## So is one better than the other?

No. The boundary between them is fuzzy to begin with. The inner loop is part of the harness, and the checks a loop relies on are harness features. You could argue the loop is one component of a bigger harness and not be wrong.

But the distinction is still useful, because they fail in different ways.

A weak harness fails per step. The agent can't find the right file, misuses a tool, or has no way to check its own work. Putting that in a loop doesn't fix it. The loop repeats whatever the harness produces, so you get the same mistake many times over and pay for each one.

A weak loop fails over time. Each individual step looks reasonable, but the work drifts, stalls, or gets declared finished when it isn't. A good harness doesn't fix that either. You end up babysitting it, nudging it forward every few minutes.

That's why, if I had to pick an order, it's harness first. The loop only pays off once a single pass is trustworthy.

## Choosing where to spend your effort

Look at how the agent is actually failing before deciding which one to work on.

**Lean toward harness work when** the agent gets things wrong even while you're watching a single attempt. It guesses instead of looking things up, breaks conventions it had no way of knowing, or can't tell whether its change worked. These are environment problems.

**Lean toward loop work when** single attempts are fine but you have to keep pushing it along. You keep typing "continue", "that's not finished", "run the tests again". You're acting as the loop yourself, and that's a sign the job can be handed off.

The shape of the task matters too. Loops suit work with a clear, machine-checkable finish line: a migration, a failing test suite, a long list of similar changes. They're poor at work where "done" is a judgment call. For that kind of work, put your energy into the harness and stay in the conversation.

Design work is where I notice this most. You have to keep the model in check, steering it back toward the result you actually need. Left to run, a product requirements doc (PRD) or design doc gets buried under technical detail, and the thing you were trying to decide gets lost somewhere in the middle.

I think it's better to keep designs small. A micro design for one piece, then the next, written progressively instead of all at once. That's still a loop. It has a small unit of work, and you're the check at the end of each pass.

An unattended loop also keeps spending tokens until something stops it, so it's only cheap when the stop condition is solid.

## One question to ask before fixing anything

Next time an agent fails, ask one thing before touching anything: if I'd been watching that exact step, would it still have gone wrong?

If yes, fix the harness. If the step was fine and the trouble only showed up over the long run, fix the loop.
