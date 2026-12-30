// Command goscan indexes an immutable source snapshot without running project code or Go tools.
package main

import (
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"os"
	"path"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

type Input struct {
	Packages map[string]string
	Files    map[string]string
}
type Pos struct {
	File                    string
	Line, End, At, Col, Len int
}
type Item struct {
	Pos
	ID, Name, Kind, Scope string
}
type Edge struct {
	From, To string
	Site     Pos
	Possible bool
}
type Diagnostic struct {
	File, Message string
}
type ImportSite struct {
	Dir  string
	Site Pos
}
type Output struct {
	Imports     []ImportSite
	Diagnostics []Diagnostic
	Nodes       []Item
	Edges       []Edge
	Refs        []Edge
	Unresolved  int
}
type Group struct {
	files []*ast.File
	info  *types.Info
}
type Packages struct {
	mods   map[string]*Group
	loaded map[string]*types.Package
	fset   *token.FileSet
}

func (p *Packages) Import(key string) (*types.Package, error) {
	if got, ok := p.loaded[key]; ok {
		if got == nil {
			return nil, fmt.Errorf("cycle %s", key)
		}
		return got, nil
	}
	g := p.mods[key]
	if g == nil {
		return nil, fmt.Errorf("outside snapshot")
	}
	p.loaded[key] = nil
	g.info = &types.Info{Defs: map[*ast.Ident]types.Object{}, Uses: map[*ast.Ident]types.Object{}, Selections: map[*ast.SelectorExpr]*types.Selection{}}
	cfg := types.Config{Importer: p, Error: func(error) {}, DisableUnusedImportCheck: true}
	pkg, _ := cfg.Check(key, p.fset, g.files, g.info)
	if pkg == nil {
		return nil, fmt.Errorf("type information unavailable")
	}
	p.loaded[key] = pkg
	return pkg, nil
}
func main() {
	var in Input
	if err := json.NewDecoder(os.Stdin).Decode(&in); err != nil {
		panic(err)
	}
	fs := token.NewFileSet()
	p := &Packages{map[string]*Group{}, map[string]*types.Package{}, fs}
	files := []string{}
	for f := range in.Files {
		files = append(files, f)
	}
	sort.Strings(files)
	var keys []string
	var out Output
	for _, f := range files {
		tree, err := parser.ParseFile(fs, f, in.Files[f], parser.SkipObjectResolution)
		if err != nil {
			out.Diagnostics = append(out.Diagnostics, Diagnostic{f, err.Error()})
			continue
		}
		key := in.Packages[f]
		if strings.HasSuffix(tree.Name.Name, "_test") {
			key += "#test"
		}
		if p.mods[key] == nil {
			p.mods[key] = &Group{}
			keys = append(keys, key)
		}
		p.mods[key].files = append(p.mods[key].files, tree)
	}
	for _, k := range keys {
		p.Import(k)
	}
	site := func(n ast.Node, at *ast.Ident) Pos {
		a := fs.PositionFor(n.Pos(), false)
		e := fs.PositionFor(n.End(), false)
		t := fs.PositionFor(at.Pos(), false)
		prefix := in.Files[t.Filename][t.Offset-t.Column+1 : t.Offset]
		return Pos{a.Filename, a.Line, e.Line, t.Line, len(utf16.Encode([]rune(prefix))), len(utf16.Encode([]rune(at.Name)))}
	}
	ids := map[types.Object]string{}
	funcs := map[*ast.FuncDecl]string{}
	for _, key := range keys {
		g := p.mods[key]
		for _, f := range g.files {
			for _, imp := range f.Imports {
				name, err := strconv.Unquote(imp.Path.Value)
				if err != nil {
					continue
				}
				if pkg := p.mods[name]; pkg != nil {
					decl := fs.PositionFor(pkg.files[0].Pos(), false)
					token := &ast.Ident{NamePos: imp.Path.Pos(), Name: imp.Path.Value}
					out.Imports = append(out.Imports, ImportSite{path.Dir(decl.Filename), site(imp.Path, token)})
				}
			}
			for _, d := range f.Decls {
				if decl, ok := d.(*ast.GenDecl); ok && decl.Tok == token.TYPE {
					for _, spec := range decl.Specs {
						typ, ok := spec.(*ast.TypeSpec)
						if !ok {
							continue
						}
						pos := site(typ, typ.Name)
						id := fmt.Sprintf("%s#go-type:%d:%s", pos.File, fs.PositionFor(typ.Pos(), false).Offset, typ.Name.Name)
						kind := "type"
						switch typ.Type.(type) {
						case *ast.InterfaceType:
							kind = "interface"
						case *ast.StructType:
							kind = "struct"
						}
						out.Nodes = append(out.Nodes, Item{pos, id, typ.Name.Name, kind, f.Name.Name})
						if obj := g.info.Defs[typ.Name]; obj != nil {
							ids[obj] = id
						}
					}
				}
				fn, ok := d.(*ast.FuncDecl)
				if !ok {
					continue
				}
				pos := site(fn, fn.Name)
				id := fmt.Sprintf("%s#go:%d:%s", pos.File, fs.PositionFor(fn.Pos(), false).Offset, fn.Name.Name)
				kind := "function"
				scope := f.Name.Name
				if fn.Recv != nil && len(fn.Recv.List) > 0 {
					kind = "method"
					r := fn.Recv.List[0].Type
					a := fs.PositionFor(r.Pos(), false)
					b := fs.PositionFor(r.End(), false)
					if b.Offset >= a.Offset && utf8.ValidString(in.Files[a.Filename][a.Offset:b.Offset]) {
						scope = in.Files[a.Filename][a.Offset:b.Offset]
					}
				}
				funcs[fn] = id
				if obj := g.info.Defs[fn.Name]; obj != nil {
					ids[obj] = id
				}
				out.Nodes = append(out.Nodes, Item{pos, id, fn.Name.Name, kind, scope})
			}
		}
	}
	for _, key := range keys {
		g := p.mods[key]
		for _, f := range g.files {
			for _, d := range f.Decls {
				fn, ok := d.(*ast.FuncDecl)
				if !ok || fn.Body == nil {
					continue
				}
				ast.Inspect(fn.Body, func(node ast.Node) bool {
					switch v := node.(type) {
					case *ast.Ident:
						if id := ids[g.info.Uses[v]]; id != "" {
							out.Refs = append(out.Refs, Edge{funcs[fn], id, site(v, v), false})
						}
					case *ast.CallExpr:
						var name *ast.Ident
						expr := v.Fun
						switch x := expr.(type) {
						case *ast.IndexExpr:
							expr = x.X
						case *ast.IndexListExpr:
							expr = x.X
						}
						switch x := expr.(type) {
						case *ast.Ident:
							name = x
						case *ast.SelectorExpr:
							name = x.Sel
						}
						if name != nil {
							target := g.info.Uses[name]
							if _, conversion := target.(*types.TypeName); conversion {
								return true
							}
							if id := ids[target]; id != "" {
								out.Edges = append(out.Edges, Edge{funcs[fn], id, site(name, name), false})
							} else if _, builtin := target.(*types.Builtin); !builtin {
								// An interface method can have a type but no concrete
								// implementation in this snapshot. Do not guess one.
								out.Unresolved++
							}
						}
					}
					return true
				})
			}
		}
	}
	if err := json.NewEncoder(os.Stdout).Encode(out); err != nil {
		panic(err)
	}
}
