// What a shell line really runs, for the guard that keeps cluster jobs to the session that leads the research.
import { expect, test } from "bun:test";
import { commands } from "../core/commands.ts";
import { jobCommand } from "../core/lease.ts";

test("words, quotes, comments, redirections and here-documents, as a shell reads them", () => {
  const words = (s: string) => commands(s).cmds.map((c) => c.words);
  expect(words(`echo "a b" 'c d' e\\ f "g \\" h" # not this`)).toEqual([["echo", "a b", "c d", "e f", 'g " h']]);
  expect(words("a 2>err >out <in b && c&d | e; (f) || g")).toEqual([["a", "b"], ["c"], ["d"], ["e"], ["f"], ["g"]]);
  expect(words("a \\\n b\nc")).toEqual([["a", "b"], ["c"]]);
  expect(words("echo a#b '' &>all")).toEqual([["echo", "a#b", ""]]);
  const h = commands("cat <<-'X' > f; next\n\tline one\n\tX\nafter <<< word");
  expect(h.cmds).toEqual([
    { words: ["cat"], input: "\tline one\n" },
    { words: ["next"], input: "" },
    { words: ["after"], input: "word\n" },
  ]);
  expect(commands(`x=$(one "$(two)") "\`three\`" '$(no)' $((1+2)) <(four)`).inner).toEqual([`one "$(two)"`, "three", "four"]);
  // A line that is not finished ends somewhere, and never hangs.
  for (const s of ['"', "'", "$(", "`", "\\", "<<", "a <<X\nb", "$((", "<("]) commands(s);
});

test.each([
  ["sbatch run.sh", "sbatch"],
  ["cd runs && sbatch run.sh", "sbatch"],
  ["cat run.sh | ssh cluster sbatch", "sbatch"],
  ['echo submitting && ssh cluster "sbatch job.sh"', "sbatch"],
  ['ls && ssh cluster "scancel 12345"', "scancel"],
  ["/usr/bin/sbatch job.sh", "sbatch"],
  ["sbatch<run.sh", "sbatch"],
  ["jid=$(sbatch --parsable run.sh); echo $jid", "sbatch"],
  ['echo "submitted $(sbatch run.sh)"', "sbatch"],
  ['for f in *.sh; do sbatch "$f"; done', "sbatch"],
  ["if [ -f run.sh ]; then srun hostname; fi", "srun"],
  ["ssh cluster 'cd runs && sbatch a.sh'", "sbatch"],
  ["ssh -o BatchMode=yes -i key cluster scancel 1", "scancel"],
  ["bash -lc 'sbatch x'", "sbatch"],
  ['wsl.exe -d Ubuntu -e bash -lc "ssh cluster sbatch x"', "sbatch"],
  ["ssh cluster <<'EOF'\ncd x\nsbatch run.sh\nEOF", "sbatch"],
  ["ssh cluster bash -s <<EOF\nscontrol release 5\nEOF", "scontrol release"],
  ["echo 'sbatch run.sh' | ssh cluster bash", "sbatch"],
  ["scontrol hold 17", "scontrol hold"],
  ["ssh cluster scontrol -v update JobId=1 TimeLimit=1", "scontrol update"],
  ["sudo -u ben sbatch y", "sbatch"],
  ["SBATCH_PARTITION=x env A=1 sbatch y", "sbatch"],
  ["ls *.sh | xargs -n 1 -I {} sbatch {}", "sbatch"],
  ["find . -name '*.sh' -exec sbatch {} \\;", "sbatch"],
  ["tmux send-keys -t main 'sbatch run.sh' Enter", "sbatch"],
  ["timeout 60 ssh cluster 'srun hostname'", "srun"],
  ["(sbatch a.sh)", "sbatch"],
  ["nohup sbatch a.sh > log 2>&1 &", "sbatch"],
  ["eval \"ssh cluster 'salloc -N 1'\"", "salloc"],
  ["cat <<EOF | ssh cluster bash\nsbatch run.sh\nEOF", "sbatch"],
  ["ssh cluster -t 'sbatch run.sh'", "sbatch"],
  ["time -p sbatch run.sh", "sbatch"],
  ["parallel -j 2 sbatch ::: a.sh b.sh", "sbatch"],
  [`git commit -m "$(cat <<'EOF'\nDon't (yet\nEOF\n)" && ssh cluster sbatch job.sh`, "sbatch"],
  [`python3 -c "import subprocess; subprocess.run(['sbatch', 'a.sh'])"`, "sbatch"],
  ["tmux new-session -d -s work 'cd runs; sbatch a.sh'", "sbatch"],
  ["screen -S work -X stuff 'sbatch a.sh\n'", "sbatch"],
])("does something to jobs: %s", (line, what) => expect(jobCommand(line)).toBe(what));

test.each([
  'ssh cluster "grep sbatch run.sh"',
  'git commit -m "fix sbatch memory"',
  "# check why sbatch failed\nsqueue -u $USER",
  "cd research && grep sbatch run-bash.sh",
  "cat run.sh && grep -n srun run.sh",
  "echo 'sbatch run.sh'",
  "cat > run.sh <<'EOF'\n#!/bin/bash\n#SBATCH -N 1\nsrun python a.py\nEOF\nchmod +x run.sh",
  "man sbatch; which sbatch; command -v sbatch",
  "scontrol show job 17",
  "ssh cluster 'scontrol show job 17; squeue; sacct -j 17'",
  "sbatch --help | head",
  "rg 'scancel|srun' docs",
  "python plot.py --label 'srun time' && open sbatch.pdf",
  "sudo grep sbatch /var/log/slurm",
  "bash check.sh",
  "ssh cluster",
  "declare -a tools=(sbatch srun); echo ${tools[0]}",
  "tmux attach -t srun",
  "tmux new-session -d -s sbatch-watch 'squeue --me'",
  `git commit -m "$(cat <<'EOF'\nWhy sbatch isn't (always) right\nEOF\n)"`,
  "python3 plot.py -c sbatch",
  "",
])("only looks, or only names one: %s", (line) => expect(jobCommand(line)).toBeUndefined());
