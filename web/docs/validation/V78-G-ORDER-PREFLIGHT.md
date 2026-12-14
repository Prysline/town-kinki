# V78 G order isolated merge-tree preflight — DO NOT MERGE

G candidates #156/#158/#153 still old base c18f56e8..., no new official cumulative pins. Exact latest observed formal c0e6539d3585ae61f30f41712142d8aa6fb8ba43 / 63daea34dcf68046c762994b6e95ac26fe680979. This is a non-authoritative compatibility preflight, not G integration, not a replacement for official candidates. No actual branch merge, no source conflict resolutions, no runtime writes or pushes of synthetic objects. CI git merge-tree creates local objects only; commit-tree creates detached temporary synthetic commits for cumulative order; none are pushed or placed on branches. All conflicts printed and later cumulative stages marked NOT_RUN; independent probes continue. Green workflow means preflight executed, not that candidates merge cleanly or gameplay passed. Static merge compatibility only, no gameplay testing claimed. Future G official candidate still requires true HTTP/SQLite/Chrome and source oracle.

- #156 c8fa1bba5a14b4ffff4d9203b27cb5f890f01866 / fdc1fa124729aa6a945caf91bffa109561808a96
- #158 d3d68089aa6f594df6d1cdb21a83bfff645d6ccb / 0be07cfb616870375f0caeb98725a539195de8c0
- #153 9fee2fc2710a933add5cb2151fbf17995a2f2545 / b97503b7b979256a062d5ead0899eb180c285fa1

No historical pins modified. Pending raw CI.